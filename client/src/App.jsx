import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, BadgeCheck, Bell, BookOpen,
  Building2, Check, ChevronDown, CircleHelp, Coins, DoorOpen, FileDown, FileSpreadsheet,
  FileText, HandCoins, Landmark, LayoutDashboard, LockKeyhole, Menu, MoreHorizontal,
  Pencil, Plus, Search, Settings2, MessageCircle, ShieldCheck, ShieldOff, Sparkles,
  Trash2, Upload, Users, UserRoundCheck, UserRoundX, WalletCards, X
} from 'lucide-react';
import zxcvbn from 'zxcvbn';
import GroupChat from './GroupChat.jsx';
import ContributionsView from './ContributionsPanel.jsx';
import LoansView from './LoansView.jsx';
import HumanVerification from './HumanVerification.jsx';
import SettingsView from './SettingsView.jsx';
import { downloadMemberImportTemplate, exportExcelFile, parseMemberImportFile } from './exportExcel.js';
import { parseContributionWorkbook } from './contributionImport.js';
import { downloadOneDriveWorkbook, getOneDriveAccessToken, getOneDriveWorkbookMetadata } from './onedrive.js';
import { prepareProfilePicture } from './profileImage.js';
import './App.css';

const API = '/api';
const numberFormat = new Intl.NumberFormat('en-KE', { maximumFractionDigits: 2 });
const money = { format: (value) => `KSh ${numberFormat.format(value ?? 0)}` };

async function request(path, options = {}) {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const response = await fetch(`${API}${path}`, {
    credentials: 'include',
    ...options,
    headers: {
      ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers
    }
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const details = Array.isArray(data.issues) ? ` ${data.issues.join(' ')}` : '';
    throw new Error(`${data.message || 'The request could not be completed.'}${details}`);
  }
  return data;
}

function initials(name = '') {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'M';
}

function ProfileAvatar({ name, photo, className }) {
  return <span className={className}>{photo ? <img src={photo} alt="" /> : initials(name)}</span>;
}

function dateLabel(date, options = { month: 'short', day: 'numeric' }) {
  return new Intl.DateTimeFormat('en-US', options).format(new Date(date));
}

function App() {
  const [user, setUser] = useState(null);
  const [dashboard, setDashboard] = useState(null);
  const [view, setView] = useState('Overview');
  const viewRef = useRef(view);
  const [members, setMembers] = useState([]);
  const [personalActivity, setPersonalActivity] = useState(null);
  const [contributionData, setContributionData] = useState(null);
  const [contributionHistory, setContributionHistory] = useState(null);
  const [contributionWorkbook, setContributionWorkbook] = useState(null);
  const [contributionLedger, setContributionLedger] = useState(null);
  const [loadingContributionLedger, setLoadingContributionLedger] = useState(false);
  const [sourceContributionWorkbook, setSourceContributionWorkbook] = useState(null);
  const [oneDriveSource, setOneDriveSource] = useState(null);
  const [oneDriveSyncStatus, setOneDriveSyncStatus] = useState('');
  const [syncingOneDrive, setSyncingOneDrive] = useState(false);
  const oneDriveSyncPromise = useRef(null);
  const [sourceWorkbookPreview, setSourceWorkbookPreview] = useState(null);
  const [loadingSourceWorkbookPreview, setLoadingSourceWorkbookPreview] = useState(false);
  const [monthlyTarget, setMonthlyTarget] = useState(150);
  const [announcementList, setAnnouncementList] = useState([]);
  const [regulations, setRegulations] = useState([]);
  const [selectedMonth, setSelectedMonth] = useState(new Date().toISOString().slice(0, 7));
  const selectedMonthRef = useRef(selectedMonth);
  const [loans, setLoans] = useState([]);
  const [memberPage, setMemberPage] = useState(1);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [passwordResetToken, setPasswordResetToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('reset-password') || '');
  const [authMode, setAuthMode] = useState(() => new URLSearchParams(window.location.hash.slice(1)).has('reset-password') ? 'reset' : 'login');
  const [mobileNav, setMobileNav] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [query, setQuery] = useState('');
  const [theme, setTheme] = useState(() => localStorage.getItem('rayner-theme') || 'light');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('rayner-theme', theme);
  }, [theme]);

  useEffect(() => { viewRef.current = view; }, [view]);
  useEffect(() => { selectedMonthRef.current = selectedMonth; }, [selectedMonth]);

  async function loadDashboard() {
    const data = await request('/dashboard');
    setDashboard(data);
  }

  useEffect(() => {
    request('/auth/me')
      .then(({ member }) => setUser(member))
      .catch(() => setUser(null))
      .finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    if (!user) {
      setDashboard(null);
      return;
    }
    if (view !== 'Overview') return;
    setError('');
    loadDashboard().catch((cause) => setError(cause.message));
  }, [user, view]);

  useEffect(() => {
    if (!user || user.role !== 'member' || view !== 'My activity') return;
    request(`/members/${user.id}/ledger`)
      .then(({ ledger }) => setPersonalActivity(ledger))
      .catch((cause) => setError(cause.message));
  }, [user, view]);

  async function authenticate(event, humanProof) {
    event.preventDefault();
    setError('');
    setAuthNotice('');
    try {
      const form = new FormData(event.currentTarget);
      const payload = Object.fromEntries(form.entries());
      const photoFile = form.get('profilePicture');
      delete payload.profilePicture;
      if (authMode === 'forgot') {
        const { message } = await request('/auth/forgot-password', {
          method: 'POST', body: JSON.stringify(payload)
        });
        setAuthNotice(message);
        return;
      }
      if (authMode === 'reset') {
        if (!passwordResetToken) throw new Error('This reset link is invalid or has expired. Request a new one.');
        if (payload.password !== payload.confirmPassword) throw new Error('The passwords do not match.');
        await request('/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token: passwordResetToken, password: payload.password })
        });
        setUser(null);
        setAuthMode('login');
        setPasswordResetToken('');
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
        setAuthNotice('Your password has been reset. Sign in with your new password.');
        return;
      }
      if (authMode === 'register') {
        if (!humanProof) throw new Error('Complete the human verification first.');
        const passwordScore = zxcvbn(payload.password || '', [payload.name, payload.email, payload.phone].filter(Boolean)).score;
        if (passwordScore < 2) throw new Error('Choose a stronger password. Aim for at least a fair rating.');
        payload.profilePicture = photoFile?.size ? await prepareProfilePicture(photoFile) : null;
        Object.assign(payload, humanProof);
      }
      const { member } = await request(`/auth/${authMode === 'login' ? 'login' : 'register'}`, {
        method: 'POST', body: JSON.stringify(payload)
      });
      setUser(member);
      setView('Overview');
    } catch (cause) { setError(cause.message); }
  }

  function changeAuthMode(mode) {
    setError('');
    setAuthNotice('');
    if (authMode === 'reset' && mode !== 'reset') {
      setPasswordResetToken('');
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
    }
    setAuthMode(mode);
  }

  async function saveProfile(payload) {
    try {
      const { member } = await request('/auth/profile', { method: 'PATCH', body: JSON.stringify(payload) });
      setUser(member);
      return true;
    } catch (cause) {
      setError(cause.message);
      return false;
    }
  }

  async function changePassword(payload) {
    try {
      await request('/auth/password', { method: 'PATCH', body: JSON.stringify(payload) });
      return true;
    } catch (cause) {
      setError(cause.message);
      return false;
    }
  }

  async function logout() {
    await request('/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    setDashboard(null);
    setView('Overview');
  }

  async function showMembers(targetView = 'Members') {
    setView(targetView);
    setMemberPage(1);
    setError('');
    try {
      const data = await request('/members');
      setMembers(data.members);
    } catch (cause) { setError(cause.message); }
  }

  async function showAnnouncements() {
    setView('Announcements');
    setError('');
    try {
      const data = await request('/announcements');
      setAnnouncementList(data.announcements);
    } catch (cause) { setError(cause.message); }
  }

  async function showRegulations() {
    setView('Rules & regulations');
    setError('');
    try {
      const data = await request('/regulations');
      setRegulations(data.regulations);
    } catch (cause) { setError(cause.message); }
  }

  async function showContributions(month = selectedMonth) {
    viewRef.current = 'Contributions';
    selectedMonthRef.current = month;
    setView('Contributions');
    setSelectedMonth(month);
    setError('');
    try {
      const [settings, data, workbookData, history, loanData, directory] = await Promise.all([
        request('/contributions/settings'),
        request(`/contributions/${month}`),
        request('/contributions/workbook'),
        request(`/contributions/history/${month.slice(0, 4)}`),
        isAdmin ? request('/loans') : Promise.resolve({ loans: [] }),
        isAdmin ? request('/members') : Promise.resolve({ members: [] })
      ]);
      setMonthlyTarget(settings.monthlyContribution);
      setContributionData(data);
      setContributionHistory(history);
      setContributionWorkbook(workbookData.workbook);
      setSourceContributionWorkbook(workbookData.sourceWorkbook);
      setOneDriveSource(workbookData.oneDriveSource);
      if (isAdmin) {
        setLoans(loanData.loans);
        setMembers(directory.members);
      }
    } catch (cause) { setError(cause.message); }
  }

  async function submitContributionWorkbook(file, records, cloudSource) {
    const form = new FormData();
    form.append('workbook', file);
    form.append('records', JSON.stringify(records));
    if (cloudSource) form.append('cloudSource', JSON.stringify(cloudSource));
    return request('/contributions/import', { method: 'POST', body: form });
  }

  async function importContributionWorkbook(file, records, cloudSource) {
    const result = await submitContributionWorkbook(file, records, cloudSource);
    await showContributions(selectedMonth);
    setOneDriveSyncStatus('');
    return result;
  }

  async function downloadContributionWorkbook(source = false) {
    try {
      const response = await fetch(`${API}/contributions/workbook/${source ? 'source/' : ''}file`, { credentials: 'include' });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.message || 'The workbook could not be downloaded.');
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = source
        ? sourceContributionWorkbook?.fileName || 'rayner-source-workbook.xlsx'
        : contributionWorkbook?.fileName || 'rayner-live-system-workbook.xlsx';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) { setError(cause.message); }
  }

  async function loadContributionLedger() {
    setLoadingContributionLedger(true);
    try {
      setContributionLedger(await request('/contributions/workbook/ledger'));
      return true;
    } catch (cause) {
      setError(cause.message);
      return false;
    } finally {
      setLoadingContributionLedger(false);
    }
  }

  async function loadSourceWorkbookPreview() {
    setLoadingSourceWorkbookPreview(true);
    try {
      setSourceWorkbookPreview(await request('/contributions/workbook/source/preview'));
      return true;
    } catch (cause) {
      setError(cause.message);
      return false;
    } finally {
      setLoadingSourceWorkbookPreview(false);
    }
  }

  async function deleteSourceWorkbook() {
    if (!window.confirm('Delete the uploaded workbook? The live system workbook will remain unchanged.')) return;
    try {
      await request('/contributions/workbook/source', { method: 'DELETE' });
      setSourceWorkbookPreview(null);
      await showContributions(selectedMonth);
    } catch (cause) { setError(cause.message); }
  }

  async function updateSourceWorkbookAccess(availableToMembers) {
    if (availableToMembers && !window.confirm('All active members will be able to view and download this original workbook. Continue?')) return;
    try {
      await request('/contributions/workbook/source/access', {
        method: 'PATCH',
        body: JSON.stringify({ availableToMembers })
      });
      if (!availableToMembers) setSourceWorkbookPreview(null);
      await showContributions(selectedMonth);
    } catch (cause) { setError(cause.message); }
  }

  async function syncOneDriveSource(source, interactive = false) {
    if (oneDriveSyncPromise.current) return oneDriveSyncPromise.current;
    const sync = (async () => {
      setSyncingOneDrive(true);
      setOneDriveSyncStatus('Checking OneDrive for workbook updates…');
      try {
        const accessToken = await getOneDriveAccessToken(interactive);
        const metadata = await getOneDriveWorkbookMetadata(source, accessToken);
        if (metadata.eTag && source.eTag && metadata.eTag === source.eTag) {
          setOneDriveSyncStatus('The OneDrive workbook is up to date.');
          return true;
        }
        if (!metadata.name?.toLowerCase().endsWith('.xlsx')) {
          throw new Error('The selected OneDrive file is no longer an .xlsx workbook.');
        }
        const { file } = await downloadOneDriveWorkbook(metadata, accessToken);
        const records = await parseContributionWorkbook(file, source.mapping);
        const updatedSource = {
          driveId: source.driveId,
          itemId: source.itemId,
          eTag: metadata.eTag || '',
          mapping: source.mapping
        };
        const result = await submitContributionWorkbook(file, records, updatedSource);
        setOneDriveSyncStatus(`Synced ${result.imported} contribution rows from OneDrive.`);
        if (viewRef.current === 'Contributions') await showContributions(selectedMonthRef.current);
        return true;
      } catch (cause) {
        setOneDriveSyncStatus(cause.message);
        setError(cause.message);
        return false;
      } finally {
        setSyncingOneDrive(false);
        oneDriveSyncPromise.current = null;
      }
    })();
    oneDriveSyncPromise.current = sync;
    return sync;
  }

  async function disconnectOneDriveSource() {
    try {
      await request('/contributions/workbook/onedrive', { method: 'DELETE' });
      setOneDriveSyncStatus('OneDrive sync is disconnected. The last uploaded workbook remains available.');
      await showContributions(selectedMonth);
      return true;
    } catch (cause) {
      setError(cause.message);
      return false;
    }
  }

  async function uploadSourceWorkbook(file) {
    const form = new FormData();
    form.append('workbook', file);
    const result = await request('/contributions/workbook/source', { method: 'POST', body: form });
    await showContributions(selectedMonth);
    setOneDriveSyncStatus('');
    return result;
  }

  async function saveMonthlyTarget(monthlyContribution) {
    try {
      await request('/contributions/settings', { method: 'PUT', body: JSON.stringify({ monthlyContribution }) });
      await showContributions(selectedMonth);
      return true;
    } catch (cause) { setError(cause.message); return false; }
  }

  async function saveContribution(memberId, amount, note) {
    try {
      await request(`/contributions/${selectedMonth}/${memberId}`, {
        method: 'PUT', body: JSON.stringify({ amount, note })
      });
      await showContributions(selectedMonth);
      return true;
    } catch (cause) { setError(cause.message); return false; }
  }

  async function saveFinanceEntry(payload) {
    try {
      await request('/contributions/entries', { method: 'POST', body: JSON.stringify(payload) });
      await showContributions(payload.month);
      return true;
    } catch (cause) { setError(cause.message); return false; }
  }

  useEffect(() => {
    if (!user || user.role !== 'admin') return undefined;
    let active = true;
    request('/contributions/workbook')
      .then(({ oneDriveSource: source }) => {
        if (active && source) return syncOneDriveSource(source, false);
        return undefined;
      })
      .catch((cause) => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [user]);

  async function showLoans() {
    setView('Loans');
    setError('');
    try {
      const [data, directory] = await Promise.all([
        request('/loans'),
        user.role === 'admin' ? request('/members') : Promise.resolve({ members: [] })
      ]);
      setLoans(data.loans);
      if (user.role === 'admin') setMembers(directory.members);
    } catch (cause) { setError(cause.message); }
  }

  async function createLoan(payload) {
    try {
      await request('/loans', { method: 'POST', body: JSON.stringify(payload) });
      await showLoans();
      return true;
    } catch (cause) { setError(cause.message); return false; }
  }

  async function editLoan(loanId, payload) {
    try {
      await request(`/loans/${loanId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      await showLoans();
      return true;
    } catch (cause) { setError(cause.message); return false; }
  }

  async function repayLoan(loanId, payload) {
    try {
      await request(`/loans/${loanId}/repayments`, { method: 'POST', body: JSON.stringify(payload) });
      await showLoans();
      return true;
    } catch (cause) { setError(cause.message); return false; }
  }

  async function editRepayment(loanId, repaymentId, payload) {
    try {
      await request(`/loans/${loanId}/repayments/${repaymentId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      await showLoans();
      return true;
    } catch (cause) { setError(cause.message); return false; }
  }

  async function deleteLoan(loanId) {
    if (!window.confirm('Delete this loan? Loans with repayment history must be retained for financial records.')) return;
    try {
      await request(`/loans/${loanId}`, { method: 'DELETE' });
      await showLoans();
    } catch (cause) { setError(cause.message); }
  }

  async function exportMembers() {
    await exportExcelFile({
      filename: 'rayner-system-members.xlsx',
      sheetName: 'Members',
      columns: [
        { header: 'Member name', key: 'name', width: 28 },
        { header: 'Phone', key: 'phone', width: 20 },
        { header: 'Email', key: 'email', width: 34 },
        { header: 'Account balance (KSh)', key: 'balance', width: 22, currency: true },
        { header: 'Joined', key: 'joined', width: 18 }
      ],
      rows: members.map((member) => ({
        name: member.name,
        phone: member.phone || '',
        email: member.email,
        balance: member.balance ?? 0,
        joined: dateLabel(member.createdAt, { year: 'numeric', month: '2-digit', day: '2-digit' })
      }))
    });
  }

  async function importMembers(rows) {
    const result = await request('/members/import', { method: 'POST', body: JSON.stringify({ members: rows }) });
    await showMembers();
    await loadDashboard();
    return result;
  }

  async function handleMemberWorkbook(file) {
    const rows = await parseMemberImportFile(file);
    return importMembers(rows);
  }

  async function exportContributions() {
    const rows = contributionData?.rows || [{
      name: user.name,
      email: user.email,
      expectedAmount: contributionData?.expectedAmount ?? monthlyTarget,
      amount: contributionData?.contribution?.amount ?? 0,
      status: contributionData?.contribution?.status ?? 'Unpaid',
      note: contributionData?.contribution?.note ?? ''
    }];
    await exportExcelFile({
      filename: `rayner-system-contributions-${selectedMonth}.xlsx`,
      sheetName: 'Contributions',
      columns: [
        { header: 'Member name', key: 'name', width: 28 },
        { header: 'Email', key: 'email', width: 34 },
        { header: 'Expected (KSh)', key: 'expectedAmount', width: 20, currency: true },
        { header: 'Contributed (KSh)', key: 'amount', width: 22, currency: true },
        { header: 'Status', key: 'status', width: 15 },
        { header: 'Note', key: 'note', width: 28 }
      ],
      rows: rows.map((row) => ({ ...row, expectedAmount: row.expectedAmount ?? monthlyTarget }))
    });
  }

  async function submitMember(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const payload = Object.fromEntries(form.entries());
      if (dialog.type === 'edit-member') {
        await request(`/members/${dialog.member._id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      } else {
        await request('/members', { method: 'POST', body: JSON.stringify(payload) });
      }
      setDialog(null);
      await showMembers();
      await loadDashboard();
    } catch (cause) { setError(cause.message); }
  }

  async function submitAdjustment(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    const memberId = dialog.member.id;
    try {
      await request(`/members/${memberId}/balance`, { method: 'PATCH', body: JSON.stringify(payload) });
      setDialog(null);
      await showMembers();
      await loadDashboard();
    } catch (cause) { setError(cause.message); }
  }

  async function removeMember(member) {
    if (!window.confirm(`Permanently remove ${member.name}'s account? Accounts with financial history must be deactivated instead.`)) return;
    try {
      await request(`/members/${member._id}`, { method: 'DELETE' });
      setMembers((current) => current.filter((entry) => entry._id !== member._id));
      await loadDashboard();
    } catch (cause) { setError(cause.message); }
  }

  async function updateMemberAccess(member, updates, confirmation) {
    if (!window.confirm(confirmation)) return;
    try {
      await request(`/members/${member._id}`, { method: 'PATCH', body: JSON.stringify(updates) });
      await showMembers();
      await loadDashboard();
    } catch (cause) { setError(cause.message); }
  }

  async function publishAnnouncement(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const important = form.has('important');
    const payload = { ...Object.fromEntries(form.entries()), important };
    const editing = dialog.type === 'edit-announcement';
    try {
      await request(editing ? `/announcements/${dialog.announcement._id}` : '/announcements', {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify(payload)
      });
      setDialog(null);
      await loadDashboard();
      await showAnnouncements();
    } catch (cause) { setError(cause.message); }
  }

  async function deleteAnnouncement(id) {
    if (!window.confirm('Delete this announcement? This cannot be undone.')) return;
    try {
      await request(`/announcements/${id}`, { method: 'DELETE' });
      await loadDashboard();
      await showAnnouncements();
    } catch (cause) { setError(cause.message); }
  }

  async function saveRegulation(event) {
    event.preventDefault();
    const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
    const editing = dialog.type === 'edit-regulation';
    try {
      await request(editing ? `/regulations/${dialog.regulation._id}` : '/regulations', {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify(payload)
      });
      setDialog(null);
      await showRegulations();
    } catch (cause) { setError(cause.message); }
  }

  async function deleteRegulation(regulation) {
    if (!window.confirm(`Delete "${regulation.title}"? This cannot be undone.`)) return;
    try {
      await request(`/regulations/${regulation._id}`, { method: 'DELETE' });
      await showRegulations();
    } catch (cause) { setError(cause.message); }
  }

  if (busy) return <div className="boot-screen"><div className="brand-mark"><Building2 size={21} /></div><span>Opening your member space</span></div>;
  if (!user || authMode === 'forgot' || authMode === 'reset') {
    return <AuthScreen mode={authMode} setMode={changeAuthMode} onSubmit={authenticate} error={error} notice={authNotice} />;
  }

  const isAdmin = user.role === 'admin';
  const navigation = isAdmin
    ? [
        { label: 'Overview', icon: LayoutDashboard },
        { label: 'Members', icon: Users, action: showMembers },
        { label: 'Contributions', icon: FileSpreadsheet, action: showContributions },
        { label: 'Loans', icon: Landmark, action: showLoans },
        { label: 'Group chat', icon: MessageCircle },
        { label: 'Announcements', icon: Bell, action: showAnnouncements },
        { label: 'Rules & regulations', icon: BookOpen, action: showRegulations },
        { label: 'Settings', icon: Settings2 }
      ]
    : [
        { label: 'Overview', icon: LayoutDashboard },
        { label: 'My activity', icon: WalletCards },
        { label: 'Contributions', icon: FileSpreadsheet, action: showContributions },
        { label: 'Loans', icon: Landmark, action: showLoans },
        { label: 'Group chat', icon: MessageCircle },
        { label: 'Announcements', icon: Bell, action: showAnnouncements },
        { label: 'Community', icon: Users, action: () => showMembers('Community') },
        { label: 'Rules & regulations', icon: BookOpen, action: showRegulations },
        { label: 'Settings', icon: Settings2 }
      ];
  const navTo = (item) => {
    setMobileNav(false);
    setError('');
    if (item.action) item.action();
    else setView(item.label);
  };

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
        <a className="brand" href="#overview" onClick={() => setView('Overview')}>
          <span className="brand-mark"><Building2 size={21} strokeWidth={2.2} /></span>
          <span className="brand-copy"><strong>RAYNER SYSTEM</strong><small>MEMBER COLLECTIVE</small></span>
        </a>
        <div className="space-label">YOUR SPACE</div>
        <nav className="primary-nav" aria-label="Main navigation">
          {navigation.map((item) => {
            const Icon = item.icon;
            const active = view === item.label;
            return <button key={item.label} className={`nav-item ${active ? 'active' : ''}`} onClick={() => navTo(item)}>
              <Icon size={18} strokeWidth={1.8} /><span>{item.label}</span>
              {item.label === 'Announcements' && dashboard?.summary?.announcementCount > 0 && isAdmin && <span className="nav-count">{dashboard.summary.announcementCount}</span>}
              {item.label === 'Announcements' && !isAdmin && <span className="nav-dot" />}
            </button>;
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-panel"><div className="help-icon"><CircleHelp size={17} /></div><div><strong>Need a hand?</strong><span>Reach your admin team</span></div><ArrowRight size={15} /></div>
          <button className="profile-row" onClick={logout} title="Sign out">
            <ProfileAvatar name={user.name} photo={user.profilePicture} className={`avatar ${isAdmin ? 'avatar-admin' : ''}`} />
            <span className="profile-copy"><strong>{user.name}</strong><small>{isAdmin ? 'Administrator' : 'Member account'}</small></span>
            <span className="profile-logout-label">Log out</span>
            <DoorOpen size={17} className="signout-icon" />
          </button>
        </div>
      </aside>
      {mobileNav && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}

      <main className="main-area">
        <header className="topbar">
          <button className="icon-button mobile-menu" onClick={() => setMobileNav(!mobileNav)} aria-label="Toggle navigation"><Menu size={20} /></button>
          <div className="breadcrumb"><span>Workspace</span><span className="crumb-separator">/</span><strong>{view}</strong></div>
          <div className="topbar-actions">
            <span className="secure-label"><ShieldCheck size={15} /> Private member space</span>
            <button className="notification-button" aria-label="Announcements" onClick={showAnnouncements}><Bell size={18} /><i /></button>
            <button className="button button-outline topbar-logout" onClick={logout}><DoorOpen size={15} /> Log out</button>
            <ProfileAvatar name={user.name} photo={user.profilePicture} className="avatar top-avatar" />
          </div>
        </header>

        <div className="page-content">
          {error && <div className="notice error-notice" role="alert"><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss"><X size={16} /></button></div>}
          {view === 'Overview' && dashboard && <Overview user={user} data={dashboard} isAdmin={isAdmin} onNavigate={setView} onShowMembers={showMembers} onShowAnnouncements={showAnnouncements} onShowRegulations={showRegulations} onPublish={() => setDialog({ type: 'announcement' })} />}
          {view === 'Group chat' && <GroupChat user={user} />}
          {view === 'Settings' && <SettingsView key={user.id} user={user} theme={theme} onThemeChange={setTheme} onSaveProfile={saveProfile} onChangePassword={changePassword} />}
          {view === 'Members' && <MembersView members={members} query={query} setQuery={setQuery} isAdmin={isAdmin} currentUserId={user.id} page={memberPage} setPage={setMemberPage} onExport={exportMembers} onImport={handleMemberWorkbook} onDownloadTemplate={downloadMemberImportTemplate} onAdd={() => setDialog({ type: 'member' })} onEdit={(member) => setDialog({ type: 'edit-member', member })} onAdjust={(member) => setDialog({ type: 'adjustment', member })} onToggleActive={(member) => updateMemberAccess(member, { active: member.active === false }, `${member.active === false ? 'Activate' : 'Deactivate'} ${member.name}'s account?`)} onChangeRole={(member) => updateMemberAccess(member, { role: member.role === 'admin' ? 'member' : 'admin' }, `${member.role === 'admin' ? 'Remove administrator access from' : 'Promote'} ${member.name}?`)} onRemove={removeMember} />}
          {view === 'Contributions' && contributionData && <ContributionsView data={contributionData} history={contributionHistory} month={selectedMonth} isAdmin={isAdmin} monthlyTarget={monthlyTarget} workbook={contributionWorkbook} workbookLedger={contributionLedger} loadingWorkbookLedger={loadingContributionLedger} sourceWorkbook={sourceContributionWorkbook} sourceWorkbookPreview={sourceWorkbookPreview} loadingSourceWorkbookPreview={loadingSourceWorkbookPreview} oneDriveSource={oneDriveSource} oneDriveSyncStatus={oneDriveSyncStatus} syncingOneDrive={syncingOneDrive} members={members} loans={loans} onMonthChange={showContributions} onSaveTarget={saveMonthlyTarget} onSaveContribution={saveContribution} onSaveFinanceEntry={saveFinanceEntry} onExport={exportContributions} onImportWorkbook={importContributionWorkbook} onUploadSourceWorkbook={uploadSourceWorkbook} onDownloadWorkbook={downloadContributionWorkbook} onDeleteSourceWorkbook={deleteSourceWorkbook} onToggleSourceAccess={updateSourceWorkbookAccess} onViewWorkbook={loadContributionLedger} onViewSourceWorkbook={loadSourceWorkbookPreview} onSyncOneDrive={syncOneDriveSource} onDisconnectOneDrive={disconnectOneDriveSource} />}
          {view === 'Loans' && <LoansView loans={loans} members={members} isAdmin={isAdmin} onCreate={createLoan} onEdit={editLoan} onRepay={repayLoan} onEditRepayment={editRepayment} onDelete={deleteLoan} />}
          {view === 'My activity' && <ActivityView activity={personalActivity ?? dashboard?.activity ?? []} balance={dashboard?.summary?.balance || 0} />}
          {view === 'Announcements' && <AnnouncementsView announcements={announcementList} isAdmin={isAdmin} onPublish={() => setDialog({ type: 'announcement' })} onEdit={(announcement) => setDialog({ type: 'edit-announcement', announcement })} onDelete={deleteAnnouncement} />}
          {view === 'Rules & regulations' && <RulesView rules={regulations} isAdmin={isAdmin} onCreate={() => setDialog({ type: 'regulation' })} onEdit={(regulation) => setDialog({ type: 'edit-regulation', regulation })} onDelete={deleteRegulation} />}
          {view === 'Community' && <CommunityView members={members} />}
        </div>
      </main>
      {dialog && <Dialog dialog={dialog} onClose={() => setDialog(null)} onSubmitMember={submitMember} onSubmitAdjustment={submitAdjustment} onPublish={publishAnnouncement} onSaveRegulation={saveRegulation} />}
    </div>
  );
}

function AuthScreen({ mode, setMode, onSubmit, error, notice }) {
  const registering = mode === 'register';
  const requestingReset = mode === 'forgot';
  const resetting = mode === 'reset';
  const [humanProof, setHumanProof] = useState(null);
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [photoPreview, setPhotoPreview] = useState('');
  const rating = password ? zxcvbn(password, [name, email, phone].filter(Boolean)).score : -1;
  const ratingLabels = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'];
  return <main className="auth-layout">
    <section className="auth-story">
      <div className="auth-story-top"><span className="brand-mark"><Building2 size={21} /></span><span>RAYNER SYSTEM</span></div>
      <div className="story-copy"><p className="eyebrow light-eyebrow"><span /> A stronger community, together</p><h1>Good things grow<br />when we <em>grow together.</em></h1><p>Your membership, your community, and everything that connects them. All in one thoughtful space.</p></div>
      <div className="story-footer"><div className="member-stack"><span>AM</span><span>JL</span><span>RK</span><span>+</span></div><span>Built around belonging</span><Sparkles size={16} /></div>
      <div className="story-decoration story-circle-one" /><div className="story-decoration story-circle-two" />
    </section>
    <section className="auth-panel">
      <div className="auth-panel-inner">
        <div className="auth-heading"><p className="eyebrow">MEMBER PORTAL</p><h2>{registering ? 'Make yourself at home.' : requestingReset ? 'Reset your password.' : resetting ? 'Choose a new password.' : 'Welcome back.'}</h2><p>{registering ? 'Create your member account to get started.' : requestingReset ? 'We’ll email you a secure link if an account matches.' : resetting ? 'Choose a new password for your account.' : 'Sign in to pick up where you left off.'}</p></div>
        <form className="auth-form" onSubmit={(event) => onSubmit(event, humanProof)}>
          {registering && <label>Full name<input name="name" autoComplete="name" placeholder="Your name" value={name} onChange={(event) => setName(event.target.value)} required minLength="2" maxLength="80" /></label>}
          {registering && <label>Phone number<input name="phone" type="tel" autoComplete="tel" placeholder="+254 712 345 678" value={phone} onChange={(event) => setPhone(event.target.value)} required /></label>}
          {!resetting && <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>}
          {!requestingReset && <label>{resetting ? 'New password' : 'Password'}<input name="password" type="password" autoComplete={registering || resetting ? 'new-password' : 'current-password'} placeholder={registering || resetting ? 'Use 8 or more characters' : 'Your password'} value={password} onChange={(event) => setPassword(event.target.value)} minLength={registering || resetting ? 8 : undefined} maxLength={resetting ? 128 : undefined} required /></label>}
          {resetting && <label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" placeholder="Enter your new password again" required minLength="8" maxLength="128" /></label>}
          {registering && <div className={`password-strength strength-${Math.max(rating, 0)}`} aria-live="polite"><div className="password-strength-track"><span style={{ width: `${Math.max(rating + 1, 0) * 20}%` }} /></div><span>Password strength: <strong>{rating < 0 ? 'Not rated' : ratingLabels[rating]}</strong></span></div>}
          {registering && <label className="profile-photo-upload">Profile picture <span className="optional-label">OPTIONAL</span><input name="profilePicture" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { const file = event.target.files?.[0]; setPhotoPreview(file ? URL.createObjectURL(file) : ''); }} />{photoPreview && <img className="profile-photo-preview" src={photoPreview} alt="Profile preview" />}</label>}
          {mode === 'login' && <div className="forgot-row"><span><LockKeyhole size={13} /> Secure, private sign-in</span><button type="button" className="text-button" onClick={() => setMode('forgot')}>Forgot password?</button></div>}
          {registering && <HumanVerification onChange={setHumanProof} />}
          {error && <div className="notice error-notice" role="alert">{error}</div>}
          {notice && <div className="notice import-success" role="status">{notice}</div>}
          <button className="button button-primary auth-submit" type="submit">{registering ? 'Create member account' : requestingReset ? 'Send reset link' : resetting ? 'Save new password' : 'Sign in to your account'}<ArrowRight size={17} /></button>
        </form>
        <p className="auth-switch">{registering ? 'Already a member?' : requestingReset || resetting ? 'Remember your password?' : 'New to the collective?'} <button type="button" className="text-button" onClick={() => { setHumanProof(null); setPassword(''); setPhotoPreview(''); setMode(registering || requestingReset || resetting ? 'login' : 'register'); }}>{registering || requestingReset || resetting ? 'Sign in' : 'Create an account'}</button></p>
        <div className="auth-privacy"><ShieldCheck size={17} /><span>Your private finance records are visible only to you. The live workbook can be downloaded, and an uploaded workbook is shared only when an administrator enables member access.</span></div>
      </div>
      <div className="auth-bottom"><span>MEMBER SERVICES</span><span>COMMITMENT · CARE · COMMUNITY</span></div>
    </section>
  </main>;
}

function PageHeading({ eyebrow, title, description, action }) {
  return <div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1>{description && <p className="page-description">{description}</p>}</div>{action}</div>;
}

function Overview({ user, data, isAdmin, onNavigate, onShowMembers, onShowAnnouncements, onShowRegulations, onPublish }) {
  const stats = isAdmin ? [
    { label: 'Registered members', value: data.summary?.memberCount ?? 0, icon: Users, note: 'In your community', color: 'green' },
    { label: 'This month’s contributions', value: money.format(data.summary?.totalMonthlyContributions ?? 0), icon: Coins, note: `${money.format(data.summary?.totalContributions ?? 0)} all time`, color: 'yellow' },
    { label: 'Loans issued', value: money.format(data.summary?.totalLoansIssued ?? 0), icon: Landmark, note: `${data.summary?.loanCount ?? 0} loans recorded`, color: 'rose' },
    { label: 'Repayments received', value: money.format(data.summary?.totalRepaymentsReceived ?? 0), icon: ArrowDownLeft, note: `${money.format(data.summary?.totalPrincipalRecovered ?? 0)} principal recovered`, color: 'green' },
    { label: 'Profit received', value: money.format(data.summary?.totalProfitsGenerated ?? 0), icon: BadgeCheck, note: 'Recorded repayment profit', color: 'yellow' },
    { label: 'Outstanding loans', value: money.format(data.summary?.outstandingLoanBalance ?? 0), icon: Landmark, note: 'Remaining principal and profit', color: 'rose' }
  ] : [
    { label: 'Your contributions', value: money.format(data.summary?.totalContributions ?? 0), icon: Coins, note: 'All recorded contribution periods', color: 'green' },
    { label: 'Loans taken', value: money.format(data.summary?.totalLoansTaken ?? 0), icon: Landmark, note: 'Total principal issued to you', color: 'yellow' },
    { label: 'Repayments made', value: money.format(data.summary?.totalRepaymentsMade ?? 0), icon: ArrowDownLeft, note: 'Across your loans', color: 'rose' },
    { label: 'Loan balance', value: money.format(data.summary?.outstandingLoanBalance ?? 0), icon: HandCoins, note: 'Remaining principal and profit', color: 'green' },
    { label: 'Member since', value: data.summary?.joinedAt ? dateLabel(data.summary.joinedAt, { month: 'short', year: 'numeric' }) : '—', icon: BadgeCheck, note: 'Part of the collective', color: 'yellow' }
  ];
  const activity = data.recentTransactions || [];

  return <>
    <PageHeading eyebrow={isAdmin ? 'ADMINISTRATOR OVERVIEW' : 'YOUR MEMBER SPACE'} title={<>A good day to<br className="desktop-break" /> be here, {user.name.split(' ')[0]}.</>} description={isAdmin ? 'A clear view of your community, all in one place.' : 'Here’s what’s happening in your community today.'} action={<div className="date-chip"><span className="date-chip-dot" />{dateLabel(new Date(), { weekday: 'short', month: 'long', day: 'numeric' })}</div>} />
    <div className="stats-grid">{stats.map((stat) => {
      const Icon = stat.icon;
      return <section className={`stat-card stat-${stat.color}`} key={stat.label}><div className="stat-top"><span>{stat.label}</span><span className="stat-icon"><Icon size={18} /></span></div><strong className="stat-value">{stat.value}</strong><span className="stat-note"><span />{stat.note}</span></section>;
    })}</div>
    {isAdmin && <DashboardCharts charts={data.charts} />}
    <div className="overview-grid">
      <section className="section-panel activity-panel">
        <div className="panel-heading"><div><p className="eyebrow">{isAdmin ? 'LIVE FINANCIAL ACTIVITY' : 'YOUR ACCOUNT'}</p><h2>Recent transactions</h2></div><button className="link-button" onClick={() => isAdmin ? onShowMembers() : onNavigate('My activity')}>View all <ArrowRight size={15} /></button></div>
        {activity.length ? <div className="activity-list">{activity.map((item) => <div className="activity-item" key={`${item.type}-${item.id}`}><span className={`activity-symbol ${item.type === 'Contribution' ? 'symbol-in' : 'symbol-member'}`}>{item.type === 'Contribution' ? <WalletCards size={16} /> : <Landmark size={16} />}</span><span className="activity-copy"><strong>{item.memberName} · {item.type}</strong><small>{item.description} · {item.createdAt ? dateLabel(item.createdAt, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Date unavailable'}</small></span><span className="activity-amount amount-positive">{money.format(item.amount)}</span></div>)}</div> : <EmptyState icon={WalletCards} title="No transactions yet" copy="Saved contributions and loan repayments will appear here." />}
        {isAdmin && <div className="recent-members"><div className="recent-members-heading"><strong>Recent member registrations</strong><button className="text-button" onClick={onShowMembers}>Manage members</button></div>{(data.recentMembers || []).length ? data.recentMembers.map((member) => <div className="recent-member-row" key={member._id}><span className="avatar">{initials(member.name)}</span><span><strong>{member.name}</strong><small>{member.email}</small></span><time>{dateLabel(member.createdAt, { month: 'short', day: 'numeric' })}</time></div>) : <p className="chart-empty">No members registered yet.</p>}</div>}
        {isAdmin && <button className="button button-outline member-cta" onClick={onShowMembers}><Users size={16} /> Manage members</button>}
      </section>
      <section className="section-panel announcements-panel">
        <div className="panel-heading"><div><p className="eyebrow">THE NOTICEBOARD</p><h2>Latest updates</h2></div><button className="icon-button more-button" onClick={onShowAnnouncements} aria-label="View all announcements"><MoreHorizontal size={19} /></button></div>
        {(data.announcements || []).length ? <div className="announcement-list">{data.announcements.slice(0, 3).map((item) => <article className={`announcement-preview ${item.important ? 'announcement-preview-important' : ''}`} key={item._id}><div className="announcement-preview-tags"><span className={`category-pill category-${item.category.toLowerCase()}`}>{item.category}</span>{item.important && <span className="important-pill">Important</span>}</div><h3>{item.title}</h3><p>{item.body}</p><div className="announcement-meta"><span>{dateLabel(item.createdAt)}</span><span className="meta-divider" /> <span>{item.author?.name || 'Admin team'}</span></div></article>)}</div> : <EmptyState icon={Bell} title="Nothing new today" copy="Community announcements will find a home here." />}
        <button className="noticeboard-link" onClick={onShowAnnouncements}>Go to noticeboard <ArrowRight size={15} /></button>
      </section>
    </div>
    <section className="rules-banner"><div className="rules-banner-icon"><BookOpen size={20} /></div><div><p className="eyebrow">A LITTLE REMINDER</p><h2>Good communities are built on good neighbors.</h2><p>Take a moment to revisit our shared values and guidelines.</p></div><button className="button button-dark" onClick={onShowRegulations}>Read our guidelines <ArrowRight size={16} /></button><div className="banner-line-art" aria-hidden="true"><span /><span /><span /><span /></div></section>
  </>;
}

function DashboardCharts({ charts }) {
  const months = charts?.months || [];
  const distribution = charts?.loanDistribution || [];
  const maxContribution = Math.max(1, ...months.map((item) => item.contributions));
  const maxRepayment = Math.max(1, ...months.map((item) => item.repayments));
  const maxOutstanding = Math.max(1, ...distribution.map((item) => item.outstanding));
  const maxPerformance = Math.max(1, ...months.flatMap((item) => [item.contributions, item.repayments]));
  const performancePoints = (key) => months.map((item, index) => {
    const x = months.length <= 1 ? 250 : 18 + index * (464 / (months.length - 1));
    const y = 142 - (item[key] / maxPerformance) * 124;
    return `${x},${y}`;
  }).join(' ');

  return <section className="dashboard-charts" aria-label="Financial charts">
    <article className="section-panel dashboard-chart-card">
      <div className="panel-heading"><div><p className="eyebrow">LAST SIX MONTHS</p><h2>Contribution trends</h2></div></div>
      <div className="dashboard-bars" role="img" aria-label="Monthly contribution totals">
        {months.map((item) => <div className="dashboard-bar-column" key={item.month}>
          <strong>{money.format(item.contributions)}</strong>
          <div className="dashboard-bar-track"><span className="contribution-bar" style={{ height: `${Math.max(3, item.contributions / maxContribution * 100)}%` }} title={`${item.label}: ${money.format(item.contributions)}`} /></div>
          <small>{item.label}</small>
        </div>)}
      </div>
    </article>
    <article className="section-panel dashboard-chart-card">
      <div className="panel-heading"><div><p className="eyebrow">TOTAL OUTSTANDING</p><h2>Loan distribution</h2></div></div>
      {distribution.length ? <div className="distribution-bars">{distribution.map((item) => <div className="distribution-row" key={item.name} title={`${item.name}: ${money.format(item.outstanding)} outstanding across ${item.count} loans`}>
        <span>{item.name}</span><div className="distribution-track"><i style={{ width: `${Math.max(2, item.outstanding / maxOutstanding * 100)}%` }} /></div><strong>{money.format(item.outstanding)}</strong>
      </div>)}</div> : <p className="chart-empty">Loan distribution will appear when loans are issued.</p>}
    </article>
    <article className="section-panel dashboard-chart-card">
      <div className="panel-heading"><div><p className="eyebrow">LAST SIX MONTHS</p><h2>Repayments received</h2></div></div>
      <div className="dashboard-bars" role="img" aria-label="Monthly loan repayments received">
        {months.map((item) => <div className="dashboard-bar-column" key={item.month}>
          <strong>{money.format(item.repayments)}</strong>
          <div className="dashboard-bar-track"><span className="repayment-bar" style={{ height: `${Math.max(3, item.repayments / maxRepayment * 100)}%` }} title={`${item.label}: ${money.format(item.repayments)}`} /></div>
          <small>{item.label}</small>
        </div>)}
      </div>
    </article>
    <article className="section-panel dashboard-chart-card">
      <div className="panel-heading"><div><p className="eyebrow">CONTRIBUTIONS VS REPAYMENTS</p><h2>Financial performance</h2></div></div>
      <svg className="performance-chart" viewBox="0 0 500 170" role="img" aria-label="Six-month contribution and repayment comparison">
        <polyline className="performance-line contributions-line" points={performancePoints('contributions')} />
        <polyline className="performance-line repayments-line" points={performancePoints('repayments')} />
        {months.map((item, index) => {
          const x = months.length <= 1 ? 250 : 18 + index * (464 / (months.length - 1));
          const contributionY = 142 - (item.contributions / maxPerformance) * 124;
          const repaymentY = 142 - (item.repayments / maxPerformance) * 124;
          return <g key={item.month}>
            <circle className="performance-point contributions-point" cx={x} cy={contributionY} r="4"><title>{item.label} contributions: {money.format(item.contributions)}</title></circle>
            <circle className="performance-point repayments-point" cx={x} cy={repaymentY} r="4"><title>{item.label} repayments: {money.format(item.repayments)}</title></circle>
            <text x={x} y="163" textAnchor="middle">{item.label}</text>
          </g>;
        })}
      </svg>
      <div className="chart-legend"><span><i className="legend-contributions" /> Contributions</span><span><i className="legend-repayments" /> Repayments</span></div>
    </article>
  </section>;
}

function MembersView({ members, query, setQuery, isAdmin, currentUserId, page, setPage, onExport, onImport, onDownloadTemplate, onAdd, onEdit, onAdjust, onToggleActive, onChangeRole, onRemove }) {
  const importInput = useRef(null);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState('');
  const [importError, setImportError] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const visible = members.filter((member) => {
    const matchesQuery = `${member.name} ${member.email || ''}`.toLowerCase().includes(query.toLowerCase());
    const matchesStatus = statusFilter === 'all' || (statusFilter === 'active' ? member.active !== false : member.active === false);
    return matchesQuery && (!isAdmin || matchesStatus);
  });
  const balancesVisible = isAdmin || members.some((member) => typeof member.balance === 'number');
  const pageSize = 20;
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  async function importWorkbook(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setImportMessage('');
    setImportError('');
    try {
      const result = await onImport(file);
      setImportMessage(`Imported ${result.imported} ${result.imported === 1 ? 'member' : 'members'}.`);
    } catch (cause) {
      setImportError(cause.message);
    } finally {
      setImporting(false);
      event.target.value = '';
    }
  }

  return <>
    <PageHeading eyebrow={isAdmin ? 'PEOPLE & ACCOUNTS' : 'YOUR COMMUNITY'} title={isAdmin ? 'Member directory.' : 'Your community.'} description={isAdmin ? 'A 20-row spreadsheet view of your member register.' : 'Meet the people who make this collective what it is.'} action={isAdmin && <div className="heading-actions"><button className="button button-outline" onClick={onDownloadTemplate}><FileDown size={16} /> Template</button><button className="button button-outline" onClick={() => importInput.current?.click()} disabled={importing}><Upload size={16} />{importing ? 'Importing…' : 'Import Excel'}</button><button className="button button-outline" onClick={onExport}><FileSpreadsheet size={16} /> Export Excel</button><button className="button button-primary" onClick={onAdd}><Plus size={17} /> Add a member</button><input ref={importInput} className="sr-only" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={importWorkbook} /></div>} />
    {isAdmin && <>
      {importMessage && <div className="notice import-success" role="status"><span>{importMessage}</span><button onClick={() => setImportMessage('')} aria-label="Dismiss"><X size={15} /></button></div>}
      {importError && <div className="notice error-notice" role="alert"><span>{importError}</span><button onClick={() => setImportError('')} aria-label="Dismiss"><X size={15} /></button></div>}
    </>}
    <section className="section-panel directory-panel"><div className="directory-toolbar"><div><h2>{isAdmin ? 'All members' : 'Community members'}</h2><span>{visible.length} of {members.length} {members.length === 1 ? 'person' : 'people'}</span></div><div className="directory-filters">{isAdmin && <select className="member-filter" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }} aria-label="Filter members by account status"><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select>}<label className="search-box"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search people" aria-label="Search people" /><kbd>⌘ K</kbd></label></div></div>
      <div className="table-scroll"><table className="member-table"><thead><tr><th>MEMBER</th><th>STATUS</th>{isAdmin && <th>ROLE</th>}<th>JOINED</th>{balancesVisible && <th>BALANCE</th>}{isAdmin && <th><span className="sr-only">Actions</span></th>}</tr></thead><tbody>{pageRows.map((member) => {
        const active = member.active !== false;
        const isSelf = member._id === currentUserId;
        return <tr key={member._id}><td><div className="table-person"><span className="avatar">{member.profilePicture ? <img src={member.profilePicture} alt="" /> : initials(member.name)}</span><span><strong>{member.name}</strong>{isAdmin && <small>{member.email}</small>}</span></div></td><td><span className={`status-pill ${active ? '' : 'inactive-status'}`}><i />{active ? 'Active' : 'Inactive'}</span></td>{isAdmin && <td><span className={`member-role ${member.role === 'admin' ? 'administrator-role' : ''}`}>{member.role === 'admin' ? 'Administrator' : 'Member'}</span></td>}<td>{dateLabel(member.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })}</td>{balancesVisible && <td><strong className="table-balance">{money.format(member.balance)}</strong></td>}{isAdmin && <td><div className="row-actions"><button className="icon-button" title="Edit member profile" aria-label={`Edit ${member.name}`} onClick={() => onEdit(member)}><Pencil size={15} /></button>{member.role === 'member' && <button className="icon-button" title="Adjust balance" aria-label={`Adjust ${member.name}'s balance`} onClick={() => onAdjust(member)}><Settings2 size={16} /></button>}<button className="icon-button" title={active ? 'Deactivate member' : 'Activate member'} aria-label={`${active ? 'Deactivate' : 'Activate'} ${member.name}`} disabled={isSelf} onClick={() => onToggleActive(member)}>{active ? <UserRoundX size={15} /> : <UserRoundCheck size={15} />}</button><button className="icon-button" title={member.role === 'admin' ? 'Remove administrator access' : 'Promote to administrator'} aria-label={`${member.role === 'admin' ? 'Demote' : 'Promote'} ${member.name}`} disabled={isSelf} onClick={() => onChangeRole(member)}>{member.role === 'admin' ? <ShieldOff size={15} /> : <ShieldCheck size={15} />}</button>{member.role === 'member' && <button className="icon-button danger-icon" title="Remove member" aria-label={`Remove ${member.name}`} onClick={() => onRemove(member)}><Trash2 size={15} /></button>}</div></td>}</tr>;
      })}</tbody></table></div>
      {visible.length === 0 && <div className="table-empty"><Users size={22} /><strong>{members.length ? 'No matching members' : 'No members to show yet'}</strong><span>{members.length ? 'Try another name or email.' : isAdmin ? 'Add your first member to get started.' : 'The directory is empty for now.'}</span></div>}
      {visible.length > 0 && <div className="table-pagination"><span>Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, visible.length)} of {visible.length}</span><div><button className="button button-outline" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</button><span>Page {currentPage} of {pageCount}</span><button className="button button-outline" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Next</button></div></div>}
    </section>
    <div className="privacy-footnote"><ShieldCheck size={16} /><span>{isAdmin ? 'Member financial records are visible to administrators only.' : balancesVisible ? 'Community-wide balance visibility is enabled by an administrator.' : 'Member balances are private and only visible to the account holder and administrators.'}</span></div>
  </>;
}

function ActivityView({ activity, balance }) {
  return <><PageHeading eyebrow="PERSONAL FINANCES" title="Your account activity." description="A private record of your balance and recent adjustments." action={<div className="balance-mini"><span>Current balance</span><strong>{money.format(balance)}</strong></div>} /><section className="section-panel activity-full-panel"><div className="panel-heading"><div><p className="eyebrow">TRANSACTION HISTORY</p><h2>Recent changes</h2></div><span className="private-tag"><LockKeyhole size={14} /> Private to you</span></div>{activity.length ? <div className="activity-list">{activity.map((item) => <div className="activity-item" key={item._id}><span className={`activity-symbol ${item.amount >= 0 ? 'symbol-in' : 'symbol-out'}`}>{item.amount >= 0 ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}</span><span className="activity-copy"><strong>{item.note}</strong><small>{dateLabel(item.createdAt, { month: 'long', day: 'numeric', year: 'numeric' })} · Updated by {item.updatedBy?.name || 'administrator'}</small></span><span className={`activity-amount ${item.amount >= 0 ? 'amount-positive' : 'amount-negative'}`}>{item.amount >= 0 ? '+' : '−'}{money.format(Math.abs(item.amount))}</span></div>)}</div> : <EmptyState icon={FileText} title="Your account is all caught up" copy="When an administrator updates your balance, the record will appear here." />}</section></>;
}

function AnnouncementsView({ announcements, isAdmin, onPublish, onEdit, onDelete }) {
  return <><PageHeading eyebrow="THE NOTICEBOARD" title="Notes from the collective." description="News, dates and updates shared with the whole community." action={isAdmin && <button className="button button-primary" onClick={onPublish}><Plus size={17} /> New announcement</button>} />{announcements.length ? <div className="noticeboard-grid">{announcements.map((item, index) => <article className={`notice-card notice-card-${index % 3} ${item.important ? 'notice-card-important' : ''} ${item.published === false ? 'notice-card-draft' : ''}`} key={item._id}><div className="notice-card-top"><span className={`category-pill category-${item.category.toLowerCase()}`}>{item.category}</span><div className="notice-card-actions">{item.important && <span className="important-pill">Important</span>}{isAdmin && <><span className={`publication-pill ${item.published === false ? 'publication-draft' : ''}`}>{item.published === false ? 'Draft' : 'Published'}</span><button className="icon-button" onClick={() => onEdit(item)} title="Edit announcement"><Pencil size={15} /></button><button className="icon-button danger-icon" onClick={() => onDelete(item._id)} title="Delete announcement"><Trash2 size={16} /></button></>}</div></div><h2>{item.title}</h2><p>{item.body}</p><div className="notice-card-footer"><span className="avatar small-avatar">{initials(item.author?.name || 'Admin')}</span><span>{item.author?.name || 'Admin team'}</span><i />Updated {dateLabel(item.updatedAt || item.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })}</div></article>)}</div> : <section className="section-panel empty-announcements"><EmptyState icon={Bell} title="The board is quiet" copy={isAdmin ? 'Share the first update with your community.' : 'There are no announcements to catch up on.'} />{isAdmin && <button className="button button-primary" onClick={onPublish}><Plus size={16} /> Write an announcement</button>}</section>}</>;
}

function RulesView({ rules, isAdmin, onCreate, onEdit, onDelete }) {
  return <><PageHeading eyebrow="OUR SHARED COMMITMENT" title="A few things we believe." description="Simple principles that help our community thrive." action={isAdmin && <button className="button button-primary" onClick={onCreate}><Plus size={17} /> New regulation</button>} /><div className="rules-intro"><span className="rules-intro-icon"><ShieldCheck size={23} /></span><p>Membership is more than an account. It is a promise to look out for one another and to care for what we are building together.</p></div>{rules.length ? <div className="rules-list">{rules.map((rule, index) => <article className={`rule-item ${rule.published === false ? 'rule-item-draft' : ''}`} key={rule._id}><span className="rule-number">{String(index + 1).padStart(2, '0')}</span><div className="rule-copy"><div className="rule-meta"><span className="category-pill category-general">{rule.category}</span>{isAdmin && <span className={`publication-pill ${rule.published === false ? 'publication-draft' : ''}`}>{rule.published === false ? 'Draft' : 'Published'}</span>}</div><h2>{rule.title}</h2><p>{rule.body}</p><small>Last updated {dateLabel(rule.updatedAt || rule.createdAt, { month: 'long', day: 'numeric', year: 'numeric' })}</small></div>{isAdmin ? <div className="rule-actions"><button className="icon-button" onClick={() => onEdit(rule)} title="Edit regulation"><Pencil size={15} /></button><button className="icon-button danger-icon" onClick={() => onDelete(rule)} title="Delete regulation"><Trash2 size={16} /></button></div> : <span className="rule-check"><Check size={17} /></span>}</article>)}</div> : <section className="section-panel empty-announcements"><EmptyState icon={BookOpen} title={isAdmin ? 'No regulations yet' : 'No published regulations'} copy={isAdmin ? 'Create your first regulation for the community.' : 'Published rules and regulations will appear here.'} />{isAdmin && <button className="button button-primary" onClick={onCreate}><Plus size={16} /> Create a regulation</button>}</section>}<div className="privacy-footnote"><LockKeyhole size={15} /><span>Questions about these guidelines? Reach out to your administrator.</span></div></>;
}

function CommunityView({ members }) {
  return <><PageHeading eyebrow="PEOPLE & BELONGING" title="Good to know you." description="A little directory of the people in your community." /><section className="community-grid">{members.map((member, index) => <article className="community-person" key={member._id}><span className={`community-avatar community-avatar-${index % 4}`}>{initials(member.name)}</span><div><h2>{member.name}</h2><p>Member since {dateLabel(member.createdAt, { month: 'short', year: 'numeric' })}</p></div><ArrowRight size={16} /></article>)}</section><div className="privacy-footnote"><ShieldCheck size={16} /><span>Member balances are never shown in the community directory.</span></div></>;
}

function EmptyState({ icon: Icon, title, copy }) {
  return <div className="empty-state"><span><Icon size={20} /></span><strong>{title}</strong><p>{copy}</p></div>;
}

function Dialog({ dialog, onClose, onSubmitMember, onSubmitAdjustment, onPublish, onSaveRegulation }) {
  let title = 'Add a member';
  let description = 'Set up a new member account for your community.';
  let submit = onSubmitMember;
  let button = 'Create member';
  const editingMember = dialog.type === 'edit-member';
  const editingAnnouncement = dialog.type === 'edit-announcement';
  const editingRegulation = dialog.type === 'edit-regulation';
  if (editingMember) {
    title = 'Edit member profile';
    description = `Update ${dialog.member.name}'s contact information.`;
    button = 'Save member';
  }
  if (dialog.type === 'adjustment') {
    title = 'Adjust balance'; description = `Record a change to ${dialog.member.name}'s account.`; submit = onSubmitAdjustment; button = 'Save adjustment';
  }
  if (dialog.type === 'announcement' || editingAnnouncement) {
    title = editingAnnouncement ? 'Edit announcement' : 'Write an announcement';
    description = editingAnnouncement ? 'Update the noticeboard item and its visibility.' : 'Share an update with every member.';
    submit = onPublish;
    button = editingAnnouncement ? 'Save announcement' : 'Save announcement';
  }
  if (dialog.type === 'regulation' || editingRegulation) {
    title = editingRegulation ? 'Edit regulation' : 'Create a regulation';
    description = editingRegulation ? 'Update the text, category, or publication status.' : 'Add a categorized rule or regulation for members.';
    submit = onSaveRegulation;
    button = editingRegulation ? 'Save regulation' : 'Save regulation';
  }
  return <div className="dialog-scrim" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><div className="dialog-heading"><div><p className="eyebrow">ADMIN WORKSPACE</p><h2 id="dialog-title">{title}</h2><p>{description}</p></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div><form className="dialog-form" onSubmit={submit}>
    {(dialog.type === 'member' || editingMember) && <><label>Full name<input name="name" required minLength="2" maxLength="80" autoFocus placeholder="Member name" defaultValue={editingMember ? dialog.member.name : ''} /></label><label>Phone number<input name="phone" type="tel" required placeholder="+254 712 345 678" defaultValue={editingMember ? dialog.member.phone : ''} /></label><label>Email address<input name="email" type="email" required placeholder="member@example.com" defaultValue={editingMember ? dialog.member.email : ''} /></label>{!editingMember && <><label>Temporary password<input name="password" type="password" required minLength="8" placeholder="At least 8 characters" /></label><label>Opening balance <span className="optional-label">OPTIONAL</span><input name="openingBalance" type="number" min="0" step="0.01" defaultValue="0" /></label></>}</>}
    {dialog.type === 'adjustment' && <><div className="adjustment-current"><span>Current balance</span><strong>{money.format(dialog.member.balance)}</strong></div><label>Amount <span className="optional-label">USE A MINUS SIGN TO SUBTRACT</span><input name="amount" type="number" step="0.01" required autoFocus placeholder="e.g. 25.00 or -10.00" /></label><label>Note<input name="note" maxLength="180" placeholder="What is this adjustment for?" /></label></>}
    {(dialog.type === 'announcement' || editingAnnouncement) && <><label>Headline<input name="title" required maxLength="100" autoFocus placeholder="A clear, friendly headline" defaultValue={editingAnnouncement ? dialog.announcement.title : ''} /></label><label>Category<select name="category" defaultValue={editingAnnouncement ? dialog.announcement.category : 'General'}><option>General</option><option>Finance</option><option>Events</option></select></label><label>Message<textarea name="body" required maxLength="1200" rows="5" placeholder="What would you like members to know?" defaultValue={editingAnnouncement ? dialog.announcement.body : ''} /></label><label>Publication status<select name="published" defaultValue={editingAnnouncement && dialog.announcement.published === false ? 'false' : 'true'}><option value="true">Published</option><option value="false">Save as draft</option></select></label><label className="content-checkbox"><input type="checkbox" name="important" defaultChecked={editingAnnouncement ? dialog.announcement.important : false} /> Mark as important</label></>}
    {(dialog.type === 'regulation' || editingRegulation) && <><label>Title<input name="title" required maxLength="100" autoFocus placeholder="Regulation title" defaultValue={editingRegulation ? dialog.regulation.title : ''} /></label><label>Category<select name="category" defaultValue={editingRegulation ? dialog.regulation.category : 'General'}><option>General</option><option>Membership</option><option>Contributions</option><option>Loans</option><option>Conduct</option></select></label><label>Regulation<textarea name="body" required maxLength="3000" rows="6" placeholder="Write the rule or regulation in clear language." defaultValue={editingRegulation ? dialog.regulation.body : ''} /></label><label>Publication status<select name="published" defaultValue={editingRegulation && dialog.regulation.published === false ? 'false' : 'true'}><option value="true">Published</option><option value="false">Save as draft</option></select></label></>}
    <div className="dialog-actions"><button type="button" className="button button-outline" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary">{button}<ArrowRight size={16} /></button></div>
  </form></section></div>;
}

export default App;
