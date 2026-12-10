import { useState } from 'react';
import { ChevronLeft, FileSpreadsheet, Folder, X } from 'lucide-react';
import { downloadOneDriveWorkbook, getOneDriveAccessToken, listOneDriveFolder } from '../services/onedrive.js';

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return '';
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function OneDrivePicker({ onSelect }) {
  const [open, setOpen] = useState(false);
  const [accessToken, setAccessToken] = useState('');
  const [folders, setFolders] = useState([{ id: null, name: 'My files' }]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function connect() {
    setLoading(true);
    setError('');
    try {
      const token = await getOneDriveAccessToken(true);
      setAccessToken(token);
      setFolders([{ id: null, name: 'My files' }]);
      setItems(await listOneDriveFolder(null, token));
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  }

  async function openFolder(item) {
    setLoading(true);
    setError('');
    try {
      setItems(await listOneDriveFolder(item.id, accessToken));
      setFolders((current) => [...current, { id: item.id, name: item.name }]);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  }

  async function navigateTo(index) {
    const target = folders[index];
    setLoading(true);
    setError('');
    try {
      setItems(await listOneDriveFolder(target.id, accessToken));
      setFolders((current) => current.slice(0, index + 1));
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  }

  async function selectFile(item) {
    setLoading(true);
    setError('');
    try {
      const workbook = await downloadOneDriveWorkbook(item, accessToken);
      await onSelect(workbook);
      setOpen(false);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  }

  return <>
    <button className="button button-outline" type="button" onClick={() => { setOpen(true); setError(''); }}>
      <FileSpreadsheet size={16} /> Choose OneDrive workbook
    </button>
    {open && <div className="dialog-scrim" onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}>
      <section className="dialog onedrive-picker" role="dialog" aria-modal="true" aria-labelledby="onedrive-picker-title">
        <div className="dialog-heading">
          <div><p className="eyebrow">MICROSOFT ONEDRIVE</p><h2 id="onedrive-picker-title">Choose a workbook</h2><p>Select the Excel file that the app should check for updates.</p></div>
          <button className="icon-button" type="button" onClick={() => setOpen(false)} aria-label="Close picker"><X size={17} /></button>
        </div>
        {error && <div className="notice error-notice" role="alert">{error}</div>}
        {!accessToken
          ? <div className="onedrive-picker-empty"><p>Sign in to Microsoft to browse files you can access.</p><button className="button button-primary" type="button" onClick={connect} disabled={loading}>{loading ? 'Connecting…' : 'Connect and browse'}</button></div>
          : <>
            <nav className="onedrive-breadcrumbs" aria-label="OneDrive folders">
              {folders.map((folder, index) => <button key={`${folder.id}-${folder.name}`} type="button" onClick={() => navigateTo(index)} disabled={loading || index === folders.length - 1}>{folder.name}</button>)}
            </nav>
            <div className="onedrive-file-list" aria-busy={loading}>
              {folders.length > 1 && <button className="onedrive-item" type="button" onClick={() => navigateTo(folders.length - 2)} disabled={loading}><ChevronLeft size={17} /><span>Back</span></button>}
              {items.map((item) => item.folder
                ? <button className="onedrive-item" key={item.id} type="button" onClick={() => openFolder(item)} disabled={loading}><Folder size={17} /><span>{item.name}</span></button>
                : <button className="onedrive-item" key={item.id} type="button" onClick={() => selectFile(item)} disabled={loading}><FileSpreadsheet size={17} /><span>{item.name}</span><small>{formatSize(item.size)}</small></button>)}
              {!items.length && !loading && <p className="onedrive-picker-empty">No Excel workbooks or folders in this location.</p>}
              {loading && <p className="onedrive-picker-empty" role="status">Loading OneDrive…</p>}
            </div>
          </>}
        <div className="dialog-actions"><button className="button button-outline" type="button" onClick={() => setOpen(false)}>Cancel</button></div>
      </section>
    </div>}
  </>;
}
