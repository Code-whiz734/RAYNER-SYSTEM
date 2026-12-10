import { useState } from 'react';
import { ArrowDownLeft, Landmark, Pencil, Plus, ReceiptText, Trash2 } from 'lucide-react';

const currency = new Intl.NumberFormat('en-KE', { maximumFractionDigits: 2 });
const money = (value) => `KSh ${currency.format(value ?? 0)}`;
const dateInputValue = (value) => {
  const date = value ? new Date(value) : new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
};

export default function LoansView({ loans, members, isAdmin, onCreate, onEdit, onRepay, onEditRepayment, onDelete }) {
  const [dialog, setDialog] = useState(null);
  const totalPrincipal = loans.reduce((total, loan) => total + loan.principal, 0);
  const totalProfit = loans.reduce((total, loan) => total + loan.profit, 0);
  const totalReturned = loans.reduce((total, loan) => total + loan.amountReturned, 0);
  const outstanding = loans.reduce((total, loan) => total + loan.remainingAmount, 0);

  async function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget).entries());
    let saved = false;
    if (dialog.type === 'create') saved = await onCreate({
      memberId: fields.memberId,
      principal: Number(fields.principal),
      profit: Number(fields.profit),
      issuedAt: fields.issuedAt,
      dueAt: fields.dueAt || null,
      purpose: fields.purpose
    });
    if (dialog.type === 'edit') saved = await onEdit(dialog.loan._id, {
      principal: Number(fields.principal),
      profit: Number(fields.profit),
      issuedAt: fields.issuedAt,
      dueAt: fields.dueAt || null,
      purpose: fields.purpose
    });
    if (dialog.type === 'repay') saved = await onRepay(dialog.loan._id, {
      month: fields.month,
      paidAt: fields.paidAt,
      principalReturned: Number(fields.principalReturned || 0),
      profitReturned: Number(fields.profitReturned || 0),
      note: fields.note
    });
    if (dialog.type === 'repay-edit') {
      const payload = { month: fields.month || null, paidAt: fields.paidAt, note: fields.note };
      if (dialog.repayment.principalReturned != null || dialog.repayment.profitReturned != null) {
        payload.principalReturned = Number(fields.principalReturned || 0);
        payload.profitReturned = Number(fields.profitReturned || 0);
      } else {
        payload.amount = Number(fields.amount);
      }
      saved = await onEditRepayment(dialog.loan._id, dialog.repayment._id, payload);
    }
    if (saved) setDialog(null);
  }

  return <section className="finance-view">
    <div className="page-heading"><div><p className="eyebrow">MEMBER FINANCES</p><h1>Loans & repayments.</h1><p className="page-description">{isAdmin ? 'Record loans, set profit, and track repayments.' : 'Your personal loan and repayment summary.'}</p></div>{isAdmin && <button className="button button-primary" onClick={() => setDialog({ type: 'create' })}><Plus size={16} /> Issue a loan</button>}</div>
    <div className="finance-summary-grid loan-summary-grid">
      <section className="finance-summary"><span>Principal issued</span><strong>{money(totalPrincipal)}</strong><small>{loans.length} {loans.length === 1 ? 'loan' : 'loans'}</small></section>
      <section className="finance-summary"><span>Agreed profit</span><strong>{money(totalProfit)}</strong><small>Recorded separately from principal</small></section>
      <section className="finance-summary"><span>{isAdmin ? 'Total returned' : 'You have returned'}</span><strong>{money(totalReturned)}</strong><small>{money(outstanding)} still outstanding</small></section>
    </div>
    <section className="section-panel finance-table-panel"><div className="finance-table-heading"><div><p className="eyebrow">{isAdmin ? 'ALL MEMBER LOANS' : 'YOUR LOAN RECORD'}</p><h2>{isAdmin ? 'Loan register' : 'Your loans'}</h2></div><span className="finance-row-count">{loans.length} records</span></div>
      {loans.length ? <div className="table-scroll"><table className="member-table finance-table loan-table"><thead><tr>{isAdmin && <th>MEMBER</th>}<th>PRINCIPAL</th><th>PROFIT</th><th>RETURNED</th><th>TOTAL DUE</th><th>REMAINING</th><th>STATUS</th>{isAdmin && <th>ACTIONS</th>}</tr></thead><tbody>{loans.map((loan) => {
        const due = loan.totalDue ?? loan.principal + loan.profit;
        const progress = due ? Math.min(loan.amountReturned / due * 100, 100) : 0;
        return <>
          <tr key={loan._id}>
          {isAdmin && <td><div className="table-person"><span className="avatar">{loan.member?.name?.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'M'}</span><span><strong>{loan.member?.name || 'Former member'}</strong><small>{loan.member?.email}</small></span></div></td>}
          <td>{money(loan.principal)}</td><td>{money(loan.profit)}</td><td>{money(loan.amountReturned)}</td><td><strong className="table-balance">{money(due)}</strong></td><td><strong className={loan.remainingAmount === 0 ? 'loan-paid' : 'table-balance'}>{money(loan.remainingAmount)}</strong><div className="loan-progress"><span style={{ width: `${progress}%` }} /></div></td><td><span className={`loan-status loan-status-${loan.status || 'active'}`}>{loan.status || (loan.remainingAmount === 0 ? 'completed' : 'active')}</span></td>
          {isAdmin && <td><div className="row-actions"><button className="icon-button" title="Edit loan terms" onClick={() => setDialog({ type: 'edit', loan })}><Pencil size={15} /></button><button className="icon-button" title="Add repayment" disabled={loan.remainingAmount <= 0} onClick={() => setDialog({ type: 'repay', loan })}><ArrowDownLeft size={16} /></button><button className="icon-button danger-icon" title={loan.repayments?.length ? 'Loans with repayment history cannot be deleted' : 'Delete loan'} disabled={Boolean(loan.repayments?.length)} onClick={() => onDelete(loan._id)}><Trash2 size={15} /></button></div></td>}
          </tr>
          <tr className="loan-details-row" key={`${loan._id}-details`}><td className="loan-detail-cell" colSpan={isAdmin ? 8 : 6}><div className="loan-purpose">{loan.purpose || 'No loan note'} <span>Issued {new Date(loan.issuedAt || loan.createdAt).toLocaleDateString('en-KE')}{loan.dueAt ? ` · Due ${new Date(loan.dueAt).toLocaleDateString('en-KE')}` : ''}</span></div>{loan.repayments?.length > 0 && <details className="repayment-details"><summary><ReceiptText size={13} /> {loan.repayments.length} repayment{loan.repayments.length === 1 ? '' : 's'}</summary><div>{loan.repayments.slice().reverse().map((repayment) => <p key={repayment._id}><span>{repayment.month || new Date(repayment.paidAt || repayment.createdAt).toISOString().slice(0, 7)} · {new Date(repayment.paidAt || repayment.createdAt).toLocaleDateString('en-KE')} · {repayment.note || 'Repayment'}{repayment.principalReturned != null ? ` · principal ${money(repayment.principalReturned)}, profit ${money(repayment.profitReturned)}` : ''}</span>{isAdmin && <button className="icon-button" title="Edit repayment" onClick={() => setDialog({ type: 'repay-edit', loan, repayment })}><Pencil size={13} /></button>}<strong>{money(repayment.amount)}</strong></p>)}</div></details>}</td></tr>
        </>;
      })}</tbody></table></div> : <div className="table-empty"><Landmark size={22} /><strong>{isAdmin ? 'No loans recorded' : 'No loans in your account'}</strong><span>{isAdmin ? 'Issued member loans will appear in this register.' : 'Your loans will appear here if one is issued.'}</span></div>}
    </section>
    <div className="privacy-footnote"><Landmark size={15} /><span>{isAdmin ? 'Loan amounts and repayments are editable by administrators only.' : 'Only administrators can change loan terms or record repayments.'}</span></div>
    {dialog && <div className="dialog-scrim" onMouseDown={(event) => event.target === event.currentTarget && setDialog(null)}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="loan-dialog-title"><div className="dialog-heading"><div><p className="eyebrow">ADMIN FINANCE</p><h2 id="loan-dialog-title">{dialog.type === 'create' ? 'Issue a loan' : dialog.type === 'edit' ? 'Edit loan terms' : dialog.type === 'repay-edit' ? 'Edit repayment' : 'Record repayment'}</h2><p>{dialog.type === 'repay' || dialog.type === 'repay-edit' ? `${dialog.loan.member?.name || 'Member'} has ${money(dialog.loan.remainingAmount)} remaining.` : 'Amounts are recorded in Kenyan shillings.'}</p></div><button className="icon-button" onClick={() => setDialog(null)} aria-label="Close">×</button></div>
      <form className="dialog-form" onSubmit={submit}>
        {dialog.type === 'create' && <label>Member<select name="memberId" required defaultValue=""><option value="" disabled>Select a member</option>{members.map((member) => <option key={member._id} value={member._id}>{member.name} · {member.email}</option>)}</select></label>}
        {(dialog.type === 'create' || dialog.type === 'edit') && <><label>Principal (KSh)<input name="principal" type="number" min="0.01" max="1000000000" step="0.01" required defaultValue={dialog.loan?.principal ?? ''} autoFocus /></label><label>Agreed profit (KSh)<input name="profit" type="number" min="0" max="1000000000" step="0.01" required defaultValue={dialog.loan?.profit ?? 0} /></label><label>Issued on<input name="issuedAt" type="date" required defaultValue={dateInputValue(dialog.loan?.issuedAt || dialog.loan?.createdAt)} /></label><label>Repayment deadline <span className="optional-label">OPTIONAL</span><input name="dueAt" type="date" min={dateInputValue(dialog.loan?.issuedAt || dialog.loan?.createdAt)} defaultValue={dialog.loan?.dueAt ? dateInputValue(dialog.loan.dueAt) : ''} /></label><label>Loan note <span className="optional-label">OPTIONAL</span><input name="purpose" maxLength="180" defaultValue={dialog.loan?.purpose ?? ''} placeholder="Purpose or agreement note" /></label></>}
        {dialog.type === 'repay' && <><label>Month<input name="month" type="month" required defaultValue={new Date().toISOString().slice(0, 7)} autoFocus /></label><label>Paid on<input name="paidAt" type="date" required defaultValue={dateInputValue()} /></label><label>Principal returned (KSh)<input name="principalReturned" type="number" min="0" max={dialog.loan.remainingAmount} step="0.01" defaultValue="0" /></label><label>Profit returned (KSh)<input name="profitReturned" type="number" min="0" max={dialog.loan.remainingAmount} step="0.01" defaultValue="0" /></label><label>Repayment note <span className="optional-label">OPTIONAL</span><input name="note" maxLength="180" placeholder="Cash, transfer, receipt reference…" /></label></>}
        {dialog.type === 'repay-edit' && <><label>Month <span className="optional-label">OPTIONAL</span><input name="month" type="month" defaultValue={dialog.repayment.month || ''} /></label><label>Paid on<input name="paidAt" type="date" required defaultValue={dateInputValue(dialog.repayment.paidAt || dialog.repayment.createdAt)} /></label>{dialog.repayment.principalReturned != null ? <><label>Principal returned (KSh)<input name="principalReturned" type="number" min="0" max={dialog.loan.remainingAmount + dialog.repayment.amount} step="0.01" defaultValue={dialog.repayment.principalReturned} /></label><label>Profit returned (KSh)<input name="profitReturned" type="number" min="0" max={dialog.loan.remainingAmount + dialog.repayment.amount} step="0.01" defaultValue={dialog.repayment.profitReturned ?? 0} /></label></> : <label>Repayment amount (KSh)<input name="amount" type="number" min="0.01" max={dialog.loan.remainingAmount + dialog.repayment.amount} step="0.01" required defaultValue={dialog.repayment.amount} /></label>}<label>Repayment note <span className="optional-label">OPTIONAL</span><input name="note" maxLength="180" defaultValue={dialog.repayment.note || ''} /></label></>}
        <div className="dialog-actions"><button type="button" className="button button-outline" onClick={() => setDialog(null)}>Cancel</button><button type="submit" className="button button-primary">{dialog.type === 'create' ? 'Create loan' : dialog.type === 'edit' ? 'Save terms' : dialog.type === 'repay-edit' ? 'Save repayment' : 'Record repayment'}</button></div>
      </form>
    </section></div>}
  </section>;
}
