import { useEffect, useRef, useState } from 'react';
import { Check, Download, Eye, EyeOff, FileSpreadsheet, Save, Trash2, Upload, Wallet, X } from 'lucide-react';
import { inspectContributionWorkbook, parseContributionWorkbook } from '../utils/contributionImport.js';
import OneDrivePicker from './OneDrivePicker.jsx';

const currency = new Intl.NumberFormat('en-KE', { maximumFractionDigits: 2 });
const money = (value) => `KSh ${currency.format(value ?? 0)}`;

function monthName(value) {
  const [year, month] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('en-KE', { month: 'long', year: 'numeric' }).format(new Date(year, month - 1, 1));
}

export default function ContributionsPanel({ data, history, month, isAdmin, monthlyTarget, workbook, workbookLedger, loadingWorkbookLedger, sourceWorkbook, sourceWorkbookPreview, loadingSourceWorkbookPreview, oneDriveSource, oneDriveSyncStatus, syncingOneDrive, members = [], loans = [], onMonthChange, onSaveTarget, onSaveContribution, onSaveFinanceEntry, onExport, onImportWorkbook, onUploadSourceWorkbook, onDownloadWorkbook, onDeleteSourceWorkbook, onToggleSourceAccess, onViewWorkbook, onViewSourceWorkbook, onSyncOneDrive, onDisconnectOneDrive }) {
  const [targetValue, setTargetValue] = useState(monthlyTarget);
  const uploadInput = useRef(null);
  const sourceUploadInput = useRef(null);
  const [uploadFile, setUploadFile] = useState(null);
  const [oneDriveWorkbookSource, setOneDriveWorkbookSource] = useState(null);
  const [sheets, setSheets] = useState([]);
  const [sheetName, setSheetName] = useState('');
  const [columns, setColumns] = useState([]);
  const [mapping, setMapping] = useState({ memberColumn: '', matchBy: 'email', amountColumn: '', monthColumn: '', noteColumn: '' });
  const [uploading, setUploading] = useState(false);
  const [uploadingSource, setUploadingSource] = useState(false);
  const [uploadMessage, setUploadMessage] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [selectedMember, setSelectedMember] = useState('');
  const [selectedLoan, setSelectedLoan] = useState('');
  const [entryContribution, setEntryContribution] = useState('');
  const [principalReturned, setPrincipalReturned] = useState('');
  const [profitReturned, setProfitReturned] = useState('');
  const [entryNote, setEntryNote] = useState('');
  const [savingEntry, setSavingEntry] = useState(false);
  const [showLiveWorkbook, setShowLiveWorkbook] = useState(false);
  const [showSourceWorkbook, setShowSourceWorkbook] = useState(false);
  useEffect(() => setTargetValue(monthlyTarget), [monthlyTarget]);
  useEffect(() => { if (!sourceWorkbook) setShowSourceWorkbook(false); }, [sourceWorkbook]);
  useEffect(() => {
    if (!members.some((member) => member._id === selectedMember)) {
      setSelectedMember(members[0]?._id || '');
    }
  }, [members, selectedMember]);
  const memberLoans = loans.filter((loan) => loan.member?._id === selectedMember && loan.remainingAmount > 0);
  useEffect(() => {
    if (!memberLoans.some((loan) => loan._id === selectedLoan)) {
      setSelectedLoan(memberLoans[0]?._id || '');
    }
  }, [memberLoans, selectedLoan]);
  const rows = data.rows || [];
  const personal = data.contribution || { amount: 0, status: 'Unpaid' };
  const collected = data.totalContributed ?? personal.amount;
  const expectedTotal = isAdmin ? rows.length * data.expectedAmount : data.expectedAmount;

  function mappedColumns(nextColumns) {
    const normalize = (header) => header.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const find = (terms) => {
      for (const term of terms) {
        const match = nextColumns.find((column) => normalize(column.header).includes(term));
        if (match) return String(match.index);
      }
      return '';
    };
    const emailColumn = nextColumns.find((column) => /email/i.test(column.header));
    const phoneColumn = nextColumns.find((column) => /phone|mobile|telephone/i.test(column.header));
    const nameColumn = nextColumns.find((column) => /member name|name/i.test(column.header));
    const identifierColumn = emailColumn || phoneColumn || nameColumn;
    setMapping({
      memberColumn: identifierColumn ? String(identifierColumn.index) : '',
      matchBy: emailColumn ? 'email' : phoneColumn ? 'phone' : 'name',
      amountColumn: find(['contributed amount', 'amount contributed', 'contribution amount', 'amount paid', 'paid amount', 'contribution', 'paid', 'amount']),
      monthColumn: find(['contribution month', 'month', 'period', 'date']),
      noteColumn: find(['note', 'remark', 'comment'])
    });
  }

  async function chooseWorkbook(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadError('');
    setUploadMessage('');
    setOneDriveWorkbookSource(null);
    try {
      const nextSheets = await inspectContributionWorkbook(file);
      setUploadFile(file);
      setSheets(nextSheets);
      setSheetName(nextSheets[0].name);
      setColumns(nextSheets[0].columns);
      mappedColumns(nextSheets[0].columns);
    } catch (cause) {
      setUploadFile(null);
      setUploadError(cause.message);
    }
  }

  async function chooseOneDriveWorkbook({ file, source }) {
    setUploadError('');
    setUploadMessage('');
    try {
      const nextSheets = await inspectContributionWorkbook(file);
      setUploadFile(file);
      setOneDriveWorkbookSource(source);
      setSheets(nextSheets);
      setSheetName(nextSheets[0].name);
      setColumns(nextSheets[0].columns);
      mappedColumns(nextSheets[0].columns);
    } catch (cause) {
      setUploadFile(null);
      setOneDriveWorkbookSource(null);
      setUploadError(cause.message);
      throw cause;
    }
  }

  function selectWorksheet(name) {
    const selected = sheets.find((sheet) => sheet.name === name);
    if (!selected) return;
    setSheetName(selected.name);
    setColumns(selected.columns);
    mappedColumns(selected.columns);
  }

  async function importWorkbook(event) {
    event.preventDefault();
    if (!uploadFile) return;
    setUploading(true);
    setUploadError('');
    setUploadMessage('');
    try {
      const records = await parseContributionWorkbook(uploadFile, { ...mapping, sheetName });
      const cloudSource = oneDriveWorkbookSource
        ? { ...oneDriveWorkbookSource, mapping: { ...mapping, sheetName } }
        : null;
      const result = await onImportWorkbook(uploadFile, records, cloudSource);
      setUploadMessage(`Imported ${result.imported} contribution rows across ${result.months.length} ${result.months.length === 1 ? 'month' : 'months'}. Updated records appear in the live member workbook, and members can compare it with the uploaded source workbook.`);
      setUploadFile(null);
      setOneDriveWorkbookSource(null);
      setSheets([]);
      setColumns([]);
      setMapping({ memberColumn: '', matchBy: 'email', amountColumn: '', monthColumn: '', noteColumn: '' });
    } catch (cause) {
      setUploadError(cause.message);
    } finally {
      setUploading(false);
    }
  }

  async function uploadSourceWorkbook(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadingSource(true);
    setUploadError('');
    setUploadMessage('');
    try {
      await onUploadSourceWorkbook(file);
      setUploadMessage(`Uploaded ${file.name}. Members can now view it alongside the live workbook. This upload did not change the live ledger.`);
    } catch (cause) {
      setUploadError(cause.message);
    } finally {
      setUploadingSource(false);
    }
  }

  function cancelImport() {
    setUploadFile(null);
    setOneDriveWorkbookSource(null);
    setSheets([]);
    setColumns([]);
    setUploadError('');
  }

  function columnOptions(optional = false) {
    return <>
      {optional && <option value="">Do not import notes</option>}
      {columns.map((column) => <option key={column.index} value={column.index}>{column.header}</option>)}
    </>;
  }

  async function saveFinanceEntry(event) {
    event.preventDefault();
    setSavingEntry(true);
    try {
      const saved = await onSaveFinanceEntry({
        memberId: selectedMember,
        month,
        contributionAmount: Number(entryContribution || 0),
        loanId: selectedLoan,
        principalReturned: Number(principalReturned || 0),
        profitReturned: Number(profitReturned || 0),
        note: entryNote
      });
      if (saved) {
        setEntryContribution('');
        setPrincipalReturned('');
        setProfitReturned('');
        setEntryNote('');
      }
    } finally {
      setSavingEntry(false);
    }
  }

  async function toggleLiveWorkbook() {
    if (showLiveWorkbook) {
      setShowLiveWorkbook(false);
      return;
    }
    setShowLiveWorkbook(true);
    const loaded = await onViewWorkbook();
    if (!loaded) setShowLiveWorkbook(false);
  }

  async function toggleSourceWorkbook() {
    if (showSourceWorkbook) {
      setShowSourceWorkbook(false);
      return;
    }
    setShowSourceWorkbook(true);
    const loaded = await onViewSourceWorkbook();
    if (!loaded) setShowSourceWorkbook(false);
  }

  return (
    <section className="finance-view">
      <header className="page-heading">
        <div>
          <p className="eyebrow">MEMBERSHIP FINANCES</p>
          <h1>Monthly contributions.</h1>
          <p className="page-description">{isAdmin ? 'Review and update each member’s contribution for the selected month.' : 'Your monthly contribution record.'}</p>
        </div>
        <div className="finance-heading-actions">
          <label className="month-picker">Month
            <input type="month" value={month} onChange={(event) => onMonthChange(event.target.value)} />
          </label>
          {isAdmin && <button className="button button-outline" onClick={() => uploadInput.current?.click()} disabled={uploading}><Upload size={16} /> Import Excel</button>}
          {isAdmin && <OneDrivePicker onSelect={chooseOneDriveWorkbook} />}
          {isAdmin && <button className="button button-outline" onClick={() => sourceUploadInput.current?.click()} disabled={uploadingSource}><Upload size={16} />{uploadingSource ? ' Uploading…' : ' Upload source workbook'}</button>}
          {workbook && <button className="button button-outline" onClick={() => onDownloadWorkbook(false)}><Download size={16} /> Download live system workbook</button>}
          {workbook && <button className="button button-outline" onClick={toggleLiveWorkbook} disabled={loadingWorkbookLedger}>{showLiveWorkbook ? <EyeOff size={16} /> : <Eye size={16} />}{loadingWorkbookLedger ? ' Loading…' : showLiveWorkbook ? ' Hide live system workbook' : ' View live system workbook'}</button>}
          {sourceWorkbook && sourceWorkbook.fileName.toLowerCase().endsWith('.xlsx') && <button className="button button-outline" onClick={toggleSourceWorkbook} disabled={loadingSourceWorkbookPreview}>{showSourceWorkbook ? <EyeOff size={16} /> : <Eye size={16} />}{loadingSourceWorkbookPreview ? ' Loading…' : showSourceWorkbook ? ' Hide uploaded workbook' : ' View uploaded workbook'}</button>}
          {sourceWorkbook && <button className="button button-outline" onClick={() => onDownloadWorkbook(true)}><Download size={16} /> Download uploaded workbook</button>}
          {isAdmin && sourceWorkbook && <button className="button button-outline" onClick={() => onToggleSourceAccess(!sourceWorkbook.availableToMembers)}>{sourceWorkbook.availableToMembers ? <EyeOff size={16} /> : <Eye size={16} />}{sourceWorkbook.availableToMembers ? ' Hide from members' : ' Make available to members'}</button>}
          {isAdmin && sourceWorkbook && <button className="button button-outline danger-workbook-button" onClick={onDeleteSourceWorkbook}><Trash2 size={16} /> Delete uploaded workbook</button>}
          {isAdmin && <button className="button button-outline" onClick={onExport}><FileSpreadsheet size={16} /> Export Excel</button>}
          {isAdmin && <input ref={uploadInput} className="sr-only" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={chooseWorkbook} />}
          {isAdmin && <input ref={sourceUploadInput} className="sr-only" type="file" accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" onChange={uploadSourceWorkbook} />}
        </div>
      </header>
      {uploadError && <div className="notice error-notice" role="alert"><span>{uploadError}</span><button onClick={() => setUploadError('')} aria-label="Dismiss"><X size={15} /></button></div>}
      {uploadMessage && <div className="notice import-success" role="status"><span>{uploadMessage}</span><button onClick={() => setUploadMessage('')} aria-label="Dismiss"><X size={15} /></button></div>}
      {workbook && <section className="shared-workbook-panel"><FileSpreadsheet size={19} /><div><strong>Live system workbook</strong><span>Generated from {workbook.contributionCount} monthly contribution records and {workbook.repaymentCount} loan repayments. Downloading always exports the latest saved data; member copies include only their own private financial records.</span></div></section>}
      {sourceWorkbook && <section className="shared-workbook-panel"><FileSpreadsheet size={19} /><div><strong>Uploaded workbook</strong><span>{sourceWorkbook.fileName} · {sourceWorkbook.importedCount ? `${sourceWorkbook.importedCount} imported rows` : 'uploaded without changing the live ledger'} · Uploaded {new Date(sourceWorkbook.uploadedAt).toLocaleDateString('en-KE')}. The original file is available for download without changing the live system workbook.{sourceWorkbook.fileName.toLowerCase().endsWith('.xls') ? ' Preview is available for .xlsx files only.' : ''}</span></div></section>}
      {isAdmin && oneDriveSource && <section className="shared-workbook-panel onedrive-sync-panel"><FileSpreadsheet size={19} /><div><strong>OneDrive updates enabled</strong><span>{oneDriveSource.fileName} is checked when an administrator opens the app. A changed workbook updates the source preview and matching monthly contributions; loan repayments are not changed.</span></div><button className="button button-outline" type="button" onClick={() => onSyncOneDrive(oneDriveSource, true)} disabled={syncingOneDrive}>{syncingOneDrive ? 'Syncing…' : 'Sync now'}</button><button className="button button-outline" type="button" onClick={onDisconnectOneDrive}>Disconnect</button></section>}
      {isAdmin && oneDriveSyncStatus && <div className="notice import-success onedrive-sync-status" role="status">{oneDriveSyncStatus}</div>}
      {!isAdmin && showLiveWorkbook && <LiveWorkbookPreview ledger={workbookLedger} loading={loadingWorkbookLedger} onRefresh={onViewWorkbook} />}
      {showSourceWorkbook && <SourceWorkbookPreview workbook={sourceWorkbookPreview} loading={loadingSourceWorkbookPreview} onRefresh={onViewSourceWorkbook} />}
      {isAdmin && <form className="section-panel contribution-import-panel finance-entry-panel" onSubmit={saveFinanceEntry}>
        <div className="finance-table-heading"><div><p className="eyebrow">MONTHLY ENTRY</p><h2>Record member activity</h2></div></div>
        <p className="contribution-import-help">Contributions add to the selected member’s total for this month. Loan returns are recorded against an existing loan, split between principal and profit.</p>
        <div className="contribution-mapping-grid">
          <label className="contribution-map-field">Member
            <select required value={selectedMember} onChange={(event) => setSelectedMember(event.target.value)}><option value="">Select a member</option>{members.map((member) => <option key={member._id} value={member._id}>{member.name} · {member.email}</option>)}</select>
          </label>
          <label className="contribution-map-field">Month
            <input type="month" required value={month} onChange={(event) => onMonthChange(event.target.value)} />
          </label>
          <label className="contribution-map-field">Contribution (KSh)
            <input type="number" min="0" max="10000000" step="0.01" value={entryContribution} onChange={(event) => setEntryContribution(event.target.value)} placeholder="Leave blank if none" />
          </label>
          <label className="contribution-map-field">Existing loan
            <select value={selectedLoan} onChange={(event) => setSelectedLoan(event.target.value)} disabled={!memberLoans.length}><option value="">No loan repayment</option>{memberLoans.map((loan) => <option key={loan._id} value={loan._id}>{loan.purpose || 'Loan'} · {money(loan.remainingAmount)} remaining</option>)}</select>
          </label>
          <label className="contribution-map-field">Principal returned (KSh)
            <input type="number" min="0" max="10000000" step="0.01" value={principalReturned} onChange={(event) => setPrincipalReturned(event.target.value)} placeholder="0" />
          </label>
          <label className="contribution-map-field">Profit returned (KSh)
            <input type="number" min="0" max="10000000" step="0.01" value={profitReturned} onChange={(event) => setProfitReturned(event.target.value)} placeholder="0" />
          </label>
          <label className="contribution-map-field">Entry note <span className="optional-label">OPTIONAL</span>
            <input maxLength="180" value={entryNote} onChange={(event) => setEntryNote(event.target.value)} placeholder="Optional note" />
          </label>
        </div>
        <div className="contribution-import-actions"><button className="button button-primary" type="submit" disabled={savingEntry || !members.length}><Save size={15} />{savingEntry ? 'Saving…' : 'Save monthly entry'}</button></div>
      </form>}
      {isAdmin && uploadFile && <form className="section-panel contribution-import-panel" onSubmit={importWorkbook}>
        <div className="finance-table-heading"><div><p className="eyebrow">IMPORT CONTRIBUTIONS</p><h2>{uploadFile.name}</h2></div><button className="icon-button" type="button" onClick={cancelImport} aria-label="Cancel import"><X size={17} /></button></div>
        <p className="contribution-import-help">Choose the columns to match members and import contribution amounts for every month in this workbook. Email is the safest member key; ambiguous names or duplicate member/month rows are rejected. Only matched contribution records are updated; the uploaded source file is retained for administrator reference.{oneDriveWorkbookSource ? ' This workbook will be checked for changes when an administrator opens the app.' : ''}</p>
        {sheets.length > 1 && <label className="contribution-map-field">Worksheet
          <select value={sheetName} onChange={(event) => selectWorksheet(event.target.value)}>{sheets.map((sheet) => <option key={sheet.name} value={sheet.name}>{sheet.name}</option>)}</select>
        </label>}
        <div className="contribution-mapping-grid">
          <label className="contribution-map-field">Member identifier column
            <select required value={mapping.memberColumn} onChange={(event) => setMapping({ ...mapping, memberColumn: event.target.value })}><option value="">Select a column</option>{columnOptions()}</select>
          </label>
          <label className="contribution-map-field">Match members by
            <select value={mapping.matchBy} onChange={(event) => setMapping({ ...mapping, matchBy: event.target.value })}><option value="email">Email</option><option value="phone">Phone number</option><option value="name">Name</option></select>
          </label>
          <label className="contribution-map-field">Contribution amount column
            <select required value={mapping.amountColumn} onChange={(event) => setMapping({ ...mapping, amountColumn: event.target.value })}><option value="">Select a column</option>{columnOptions()}</select>
          </label>
          <label className="contribution-map-field">Month column
            <select required value={mapping.monthColumn} onChange={(event) => setMapping({ ...mapping, monthColumn: event.target.value })}><option value="">Select a column</option>{columnOptions()}</select>
          </label>
          <label className="contribution-map-field">Note column <span className="optional-label">OPTIONAL</span>
            <select value={mapping.noteColumn} onChange={(event) => setMapping({ ...mapping, noteColumn: event.target.value })}>{columnOptions(true)}</select>
          </label>
        </div>
        <div className="contribution-import-actions"><button className="button button-primary" type="submit" disabled={uploading || !mapping.memberColumn || !mapping.amountColumn || !mapping.monthColumn}><Upload size={15} />{uploading ? 'Importing…' : 'Import and update ledger'}</button><button className="button button-outline" type="button" onClick={cancelImport} disabled={uploading}>Cancel</button></div>
      </form>}
      <div className="finance-summary-grid">
        <Summary title="Expected this month" value={money(isAdmin ? expectedTotal : data.expectedAmount)} note={isAdmin ? `${rows.length} members × ${money(data.expectedAmount)}` : `Monthly amount: ${money(data.expectedAmount)}`} />
        <Summary title={isAdmin ? 'Collected' : 'Your contribution'} value={money(collected)} note={isAdmin ? `${money(Math.max(expectedTotal - collected, 0))} outstanding` : personal.status} />
        <Summary title="Period" value={monthName(month)} note={isAdmin ? `${rows.length} member records` : 'Private to your account'} />
      </div>
      {history && <section className="section-panel finance-table-panel contribution-history">
        <div className="finance-table-heading"><div><p className="eyebrow">{isAdmin ? 'ORGANIZATION TOTALS' : 'YOUR CONTRIBUTIONS'}</p><h2>{history.year} contribution summary</h2></div><strong>{money(history.total)}</strong></div>
        <div className="table-scroll"><table className="member-table finance-table">
          <thead><tr><th>MONTH</th><th>TOTAL CONTRIBUTED</th><th>RECORDS</th></tr></thead>
          <tbody>{history.months.map((entry) => <tr key={entry.month}><td>{monthName(entry.month)}</td><td>{money(entry.total)}</td><td>{entry.records}</td></tr>)}</tbody>
        </table></div>
      </section>}
      {isAdmin && <form className="contribution-setting" onSubmit={(event) => { event.preventDefault(); onSaveTarget(Number(targetValue)); }}>
        <div className="setting-icon"><Wallet size={18} /></div>
        <div className="setting-copy"><strong>Standard monthly amount</strong><span>Applies as the expected contribution for every member.</span></div>
        <label><span className="sr-only">Standard monthly amount in KSh</span><input type="number" min="0" max="10000000" step="0.01" value={targetValue} onChange={(event) => setTargetValue(event.target.value)} /></label>
        <strong className="currency-label">KSh</strong>
        <button className="button button-primary" type="submit"><Save size={15} /> Save amount</button>
      </form>}
      <section className="section-panel finance-table-panel">
        <div className="finance-table-heading"><div><p className="eyebrow">{isAdmin ? 'MONTHLY REGISTER' : 'YOUR RECORD'}</p><h2>{isAdmin ? 'Member contributions' : monthName(month)}</h2></div>{isAdmin && <span className="finance-row-count">{rows.length} members</span>}</div>
        {isAdmin
          ? <ContributionSpreadsheet rows={rows} onSave={onSaveContribution} />
          : <PersonalContribution month={month} contribution={personal} expected={data.expectedAmount} />}
      </section>
      <div className="privacy-footnote"><Check size={15} /><span>{isAdmin ? 'Members can view only their own in-app records. They can preview both workbooks but cannot download them or change records.' : 'Your in-app contribution record is private. Both shared workbooks are view-only; changes can only be made by an administrator.'}</span></div>
    </section>
  );
}

function LiveWorkbookPreview({ ledger, loading, onRefresh }) {
  const members = ledger?.members || [];
  const contributions = ledger?.contributions || [];
  const loans = ledger?.loans || [];
  const repayments = ledger?.repayments || [];
  const summary = ledger?.summary;
  return <section className="section-panel finance-table-panel live-workbook-preview">
    <div className="finance-table-heading">
      <div><p className="eyebrow">READ-ONLY VIEW</p><h2>Live finance workbook</h2></div>
      <button className="button button-outline" onClick={onRefresh} disabled={loading}><FileSpreadsheet size={15} />{loading ? 'Refreshing…' : 'Refresh'}</button>
    </div>
    <p className="contribution-import-help">This view cannot be edited. Ask an administrator to correct a record. Reload the workbook to see the latest saved changes. Member copies show only the viewer’s private financial records.</p>
    {loading && !ledger ? <p role="status">Loading workbook…</p> : <>
      {summary && <div className="finance-summary-grid workbook-summary-grid">
        <Summary title="Total contributions" value={money(summary.totalContributions)} note="Visible ledger records" />
        <Summary title="Loans issued" value={money(summary.totalLoansIssued)} note="Principal issued" />
        <Summary title="Repayments received" value={money(summary.totalRepayments)} note={`Profits received: ${money(summary.totalProfitReceived)}`} />
        <Summary title="Outstanding balances" value={money(summary.outstandingBalance)} note="Remaining loan balances" />
      </div>}
      <div className="live-workbook-section">
        <h3>Members</h3>
        <div className="table-scroll"><table className="member-table finance-table">
          <thead><tr><th>MEMBER ID</th><th>FULL NAME</th><th>EMAIL</th><th>PHONE</th><th>STATUS</th><th>REGISTERED</th></tr></thead>
          <tbody>{members.map((member) => <tr key={member.id}><td>{member.id}</td><td>{member.name}</td><td>{member.email || '—'}</td><td>{member.phone || '—'}</td><td>{member.status}</td><td>{member.registeredAt ? new Date(member.registeredAt).toLocaleDateString('en-KE') : '—'}</td></tr>)}</tbody>
        </table>{!members.length && <div className="table-empty">No member records yet.</div>}</div>
      </div>
      <div className="live-workbook-section">
        <h3>Monthly contributions</h3>
        <div className="table-scroll"><table className="member-table finance-table">
          <thead><tr><th>MEMBER</th><th>MONTH</th><th>CONTRIBUTION</th><th>TRANSACTION DATE</th><th>NOTE</th></tr></thead>
          <tbody>{contributions.map((record, index) => <tr key={`${record.month}-${record.member}-${index}`}>
            <td>{record.member}</td><td>{monthName(record.month)}</td><td>{money(record.amount)}</td><td>{record.recordedAt ? new Date(record.recordedAt).toLocaleDateString('en-KE') : '—'}</td><td>{record.note || '—'}</td>
          </tr>)}</tbody>
        </table>{!contributions.length && <div className="table-empty">No contribution records yet.</div>}</div>
      </div>
      <div className="live-workbook-section">
        <h3>Loans issued</h3>
        <div className="table-scroll"><table className="member-table finance-table">
          <thead><tr><th>LOAN ID</th><th>BORROWER</th><th>PRINCIPAL</th><th>PROFIT</th><th>ISSUED</th><th>DEADLINE</th><th>STATUS</th><th>OUTSTANDING</th></tr></thead>
          <tbody>{loans.map((loan) => <tr key={loan.id}><td>{loan.id}</td><td>{loan.member}</td><td>{money(loan.principal)}</td><td>{money(loan.profit)}</td><td>{loan.issuedAt ? new Date(loan.issuedAt).toLocaleDateString('en-KE') : '—'}</td><td>{loan.dueAt ? new Date(loan.dueAt).toLocaleDateString('en-KE') : '—'}</td><td>{loan.status}</td><td>{money(loan.remaining)}</td></tr>)}</tbody>
        </table>{!loans.length && <div className="table-empty">No loan records yet.</div>}</div>
      </div>
      <div className="live-workbook-section">
        <h3>Loan repayments</h3>
        <div className="table-scroll"><table className="member-table finance-table">
          <thead><tr><th>LOAN ID</th><th>MEMBER</th><th>REPAYMENT DATE</th><th>PRINCIPAL</th><th>PROFIT</th><th>TOTAL</th><th>NOTE</th></tr></thead>
          <tbody>{repayments.map((repayment, index) => <tr key={`${repayment.month}-${repayment.member}-${index}`}>
            <td>{repayment.loanId}</td><td>{repayment.member}</td><td>{repayment.recordedAt ? new Date(repayment.recordedAt).toLocaleDateString('en-KE') : repayment.month || '—'}</td><td>{repayment.principalReturned == null ? '—' : money(repayment.principalReturned)}</td><td>{repayment.profitReturned == null ? '—' : money(repayment.profitReturned)}</td><td>{money(repayment.amount)}</td><td>{repayment.note || '—'}</td>
          </tr>)}</tbody>
        </table>{!repayments.length && <div className="table-empty">No loan repayments yet.</div>}</div>
      </div>
    </>}
  </section>;
}

function SourceWorkbookPreview({ workbook, loading, onRefresh }) {
  return <section className="section-panel finance-table-panel live-workbook-preview">
    <div className="finance-table-heading">
      <div><p className="eyebrow">READ-ONLY VIEW</p><h2>{workbook?.fileName || 'Uploaded source workbook'}</h2></div>
      <button className="button button-outline" onClick={onRefresh} disabled={loading}><FileSpreadsheet size={15} />{loading ? 'Refreshing…' : 'Refresh'}</button>
    </div>
    <p className="contribution-import-help">This is the uploaded Excel workbook for comparison with the live finance ledger. It is view-only; changes must be made by an administrator. Large worksheets may be truncated in this preview.</p>
    {loading && !workbook ? <p role="status">Loading uploaded workbook…</p> : workbook?.worksheets.map((sheet) => {
      const columnCount = Math.max(0, ...sheet.rows.map((row) => row.length));
      return <div className="live-workbook-section" key={sheet.name}>
        <h3>{sheet.name}</h3>
        {sheet.truncated && <p className="contribution-import-help">Showing {sheet.rows.length} of {sheet.totalRows} rows and {columnCount} of {sheet.totalColumns} columns.</p>}
        <div className="table-scroll"><table className="member-table finance-table source-workbook-table">
          <thead><tr><th>ROW</th>{Array.from({ length: columnCount }, (_, index) => <th key={index}>COLUMN {index + 1}</th>)}</tr></thead>
          <tbody>{sheet.rows.map((row, rowIndex) => <tr key={`${sheet.name}-${rowIndex}`}><td>{rowIndex + 1}</td>{Array.from({ length: columnCount }, (_, columnIndex) => {
            const value = row[columnIndex];
            return <td key={columnIndex}>{value == null ? '' : typeof value === 'boolean' ? String(value).toUpperCase() : String(value)}</td>;
          })}</tr>)}</tbody>
        </table>{!sheet.rows.length && <div className="table-empty">This worksheet has no visible cell values.</div>}</div>
      </div>;
    })}
  </section>;
}

function Summary({ title, value, note }) {
  return <section className="finance-summary"><span>{title}</span><strong>{value}</strong><small>{note}</small></section>;
}

function ContributionSpreadsheet({ rows, onSave }) {
  return <div className="table-scroll">
    {rows.length ? <table className="member-table finance-table">
      <thead><tr><th>MEMBER</th><th>EXPECTED</th><th>CONTRIBUTED</th><th>STATUS</th><th>NOTE</th><th><span className="sr-only">Save</span></th></tr></thead>
      <tbody>{rows.map((row) => <ContributionRow key={row.memberId} row={row} onSave={onSave} />)}</tbody>
    </table> : <div className="table-empty"><Wallet size={22} /><strong>No members to reconcile</strong><span>Add member accounts to begin the monthly register.</span></div>}
  </div>;
}

function PersonalContribution({ month, contribution, expected }) {
  const progress = expected ? Math.min(contribution.amount / expected * 100, 100) : 0;
  return <div className="member-contribution-card">
    <div><span className={`finance-status status-${contribution.status.toLowerCase()}`}>{contribution.status}</span><h3>{money(contribution.amount)}</h3><p>of {money(expected)} expected for {monthName(month)}</p></div>
    <div className="contribution-progress"><span style={{ width: `${progress}%` }} /></div>
    <small>{contribution.recordedAt ? `Last updated ${new Date(contribution.recordedAt).toLocaleDateString('en-KE')}` : 'No contribution has been recorded for this month.'}</small>
  </div>;
}

function ContributionRow({ row, onSave }) {
  const [amount, setAmount] = useState(row.amount);
  const [note, setNote] = useState(row.note);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setAmount(row.amount); setNote(row.note); }, [row.amount, row.note]);
  const changed = Number(amount) !== row.amount || note !== row.note;
  async function save() {
    setSaving(true);
    await onSave(row.memberId, Number(amount), note);
    setSaving(false);
  }
  return <tr>
    <td><div className="table-person"><span className="avatar">{row.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span><span><strong>{row.name}</strong><small>{row.email}</small></span></div></td>
    <td>{money(row.expectedAmount)}</td>
    <td><label className="sr-only" htmlFor={`contribution-${row.memberId}`}>Contribution amount for {row.name}</label><input id={`contribution-${row.memberId}`} className="sheet-input amount-input" type="number" min="0" max="10000000" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></td>
    <td><span className={`finance-status status-${row.status.toLowerCase()}`}>{row.status}</span></td>
    <td><label className="sr-only" htmlFor={`note-${row.memberId}`}>Note for {row.name}</label><input id={`note-${row.memberId}`} className="sheet-input note-input" value={note} maxLength="180" onChange={(event) => setNote(event.target.value)} placeholder="Optional note" /></td>
    <td><button className="icon-button save-row-button" title={`Save ${row.name}'s contribution`} onClick={save} disabled={!changed || saving}><Save size={15} /></button></td>
  </tr>;
}
