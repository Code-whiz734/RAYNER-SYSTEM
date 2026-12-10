import { useRef, useState } from 'react';
import { Download, FileSpreadsheet, Trash2, Upload } from 'lucide-react';

export default function ContributionWorkbookView({ isAdmin, sourceWorkbook, onUpload, onOpenInExcel, onDownload, onDelete }) {
  const uploadInput = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploading(true);
    setMessage('');
    setError('');
    try {
      await onUpload(file);
      setMessage(`${file.name} uploaded successfully.`);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="contribution-workbook-page">
      <header className="page-heading">
        <div>
          <p className="eyebrow">MEMBER DOCUMENTS</p>
          <h1>Contributions.</h1>
          <p className="page-description">
            {isAdmin
              ? 'Upload the Excel workbook shared with members.'
              : 'Open the shared contribution workbook in Excel.'}
          </p>
        </div>
        {isAdmin && (
          <>
            <button
              className="button button-primary"
              type="button"
              onClick={() => uploadInput.current?.click()}
              disabled={uploading}
            >
              <Upload size={16} />
              {uploading ? 'Uploading…' : sourceWorkbook ? 'Replace workbook' : 'Upload workbook'}
            </button>
            <input
              ref={uploadInput}
              className="sr-only"
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={upload}
            />
          </>
        )}
      </header>

      {error && <div className="notice error-notice" role="alert">{error}</div>}
      {message && <div className="notice import-success" role="status">{message}</div>}

      {sourceWorkbook ? (
        <section className="section-panel contribution-workbook-card">
          <span className="contribution-workbook-icon"><FileSpreadsheet size={30} /></span>
          <div className="contribution-workbook-copy">
            <strong>{sourceWorkbook.fileName}</strong>
            <span>
              Uploaded {sourceWorkbook.uploadedAt
                ? new Date(sourceWorkbook.uploadedAt).toLocaleDateString('en-KE')
                : 'recently'}
            </span>
          </div>
          <button className="button button-primary" type="button" onClick={onOpenInExcel}>
            <FileSpreadsheet size={16} />
            Open in Excel
          </button>
          <button className="button button-outline" type="button" onClick={onDownload}>
            <Download size={16} />
            Download file
          </button>
          {isAdmin && (
            <button className="button button-outline danger-workbook-button" type="button" onClick={onDelete}>
              <Trash2 size={16} />
              Delete
            </button>
          )}
        </section>
      ) : (
        <section className="section-panel contribution-workbook-empty">
          <span><FileSpreadsheet size={28} /></span>
          <strong>No workbook uploaded</strong>
          <p>{isAdmin ? 'Upload an Excel workbook to make it available to members.' : 'The administrator has not shared a workbook yet.'}</p>
        </section>
      )}
    </section>
  );
}
