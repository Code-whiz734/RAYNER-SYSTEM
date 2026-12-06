import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, FileKey2, KeyRound, LockKeyhole, MessageCircle, RefreshCw, Send, ShieldCheck, Users } from 'lucide-react';
import {
  createChatIdentity, createRecoveryFile, decryptChatMessage, encryptChatMessage,
  clearChatIdentity, fingerprintForKey, readRecoveryFile, unlockChatIdentity
} from './chatCrypto.js';

const API = '/api/chat';

async function chatRequest(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options.headers },
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Chat request failed.');
  return data;
}

function formatTime(date) {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(date));
}

export default function GroupChat({ user }) {
  const [identityInfo, setIdentityInfo] = useState(null);
  const [identity, setIdentity] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [recoveryFile, setRecoveryFile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    chatRequest('/identity')
      .then((data) => { if (active) setIdentityInfo(data); })
      .catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const refresh = useCallback(async () => {
    const [participantData, messageData] = await Promise.all([
      chatRequest('/participants'),
      chatRequest('/messages')
    ]);
    setParticipants(participantData.participants);
    const decrypted = await Promise.all(messageData.messages.map(async (message) => {
      try {
        const result = await decryptChatMessage(message, identity);
        return { ...message, text: result.text, firstContact: result.firstContact, decryptError: '' };
      } catch (cause) {
        return { ...message, text: '', firstContact: false, decryptError: cause.message };
      }
    }));
    setMessages(decrypted);
  }, [identity]);

  useEffect(() => {
    if (!identity) return undefined;
    let active = true;
    const update = () => refresh().catch((cause) => { if (active) setError(cause.message); });
    update();
    const timer = window.setInterval(update, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [identity, refresh]);

  const fingerprints = useMemo(() => participants.map((participant) => ({
    ...participant,
    fingerprint: participant.signPublicKey ? fingerprintForKey(participant.signPublicKey) : Promise.resolve('Not set up')
  })), [participants]);
  const [fingerprintLabels, setFingerprintLabels] = useState({});

  useEffect(() => () => clearChatIdentity(identity), [identity]);

  useEffect(() => {
    let active = true;
    Promise.all(fingerprints.map(async (participant) => [participant.id, await participant.fingerprint]))
      .then((values) => { if (active) setFingerprintLabels(Object.fromEntries(values)); });
    return () => { active = false; };
  }, [fingerprints]);

  async function createIdentity(event) {
    event.preventDefault();
    setError('');
    const fields = Object.fromEntries(new FormData(event.currentTarget).entries());
    if (fields.passphrase !== fields.confirmPassphrase) return setError('The passphrases do not match.');
    try {
      const created = await createChatIdentity(fields.passphrase, identityInfo.memberId);
      await chatRequest('/identity', {
        method: 'PUT',
        body: JSON.stringify({ publicKey: created.publicKey, signPublicKey: created.signPublicKey, vault: created.vault })
      });
      setIdentityInfo({ ...identityInfo, publicKey: created.publicKey, signPublicKey: created.signPublicKey, vault: created.vault });
      setIdentity(created);
      setNotice('Your encrypted chat identity is ready. Download its recovery file and keep it somewhere private.');
    } catch (cause) { setError(cause.message); }
  }

  async function unlockWithPassphrase(passphrase, selectedRecoveryFile = recoveryFile) {
    setError('');
    try {
      let vault = identityInfo.vault;
      let publicKey = identityInfo.publicKey;
      let signPublicKey = identityInfo.signPublicKey;
      if (selectedRecoveryFile) {
        const recovery = await readRecoveryFile(selectedRecoveryFile);
        if (publicKey && (recovery.publicKey !== publicKey || recovery.signPublicKey !== signPublicKey)) {
          throw new Error('This recovery file belongs to a different chat identity.');
        }
        vault = recovery.vault;
        publicKey = recovery.publicKey;
        signPublicKey = recovery.signPublicKey;
      }
      if (!vault || !publicKey || !signPublicKey) throw new Error('Select your encrypted recovery file to restore this identity.');
      const opened = await unlockChatIdentity(vault, passphrase, identityInfo.memberId, publicKey, signPublicKey);
      if (!identityInfo.publicKey) {
        await chatRequest('/identity', {
          method: 'PUT', body: JSON.stringify({ publicKey, signPublicKey, vault })
        });
        setIdentityInfo({ ...identityInfo, publicKey, signPublicKey, vault });
      }
      setIdentity(opened);
      setRecoveryFile(null);
      setNotice('Chat unlocked on this device.');
    } catch (cause) { setError(cause.message); }
  }

  async function unlock(event) {
    event.preventDefault();
    const passphrase = new FormData(event.currentTarget).get('passphrase');
    await unlockWithPassphrase(passphrase);
  }

  async function downloadRecovery() {
    try {
      const blob = await createRecoveryFile(identity);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'rayner-system-chat-recovery.json';
      link.click();
      URL.revokeObjectURL(url);
      setNotice('Encrypted recovery file downloaded. Keep it separate from your passphrase.');
    } catch (cause) { setError(cause.message); }
  }

  async function sendMessage(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError('');
    try {
      const payload = await encryptChatMessage(text, identity, participants);
      await chatRequest('/messages', { method: 'POST', body: JSON.stringify(payload) });
      setDraft('');
      await refresh();
    } catch (cause) { setError(cause.message); }
    finally { setSending(false); }
  }

  if (loading) return <div className="chat-loading"><span className="brand-mark"><MessageCircle size={19} /></span><span>Opening encrypted group chat</span></div>;

  if (!identity) {
    const needsSetup = !identityInfo?.publicKey;
    return <section className="chat-onboarding">
      <div className="chat-onboarding-mark"><LockKeyhole size={23} /></div>
      <p className="eyebrow">PRIVATE GROUP CONVERSATION</p>
      <h1>{needsSetup ? 'Set up your chat keys.' : 'Unlock your chat.'}</h1>
      <p className="chat-onboarding-copy">Messages are encrypted on your device. Your private key is protected by a chat passphrase and is never sent to the server.</p>
      <form className="chat-key-form" onSubmit={needsSetup ? createIdentity : unlock}>
        <label>{needsSetup ? 'Create a chat passphrase' : 'Chat passphrase'}<input name="passphrase" type="password" required minLength="12" autoComplete="off" placeholder="Use at least 12 characters" /></label>
        {needsSetup && <label>Confirm passphrase<input name="confirmPassphrase" type="password" required minLength="12" autoComplete="off" placeholder="Enter it again" /></label>}
        {!needsSetup && <label className="recovery-upload"><span><FileKey2 size={16} /> Recovery file <small>OPTIONAL</small></span><input type="file" accept="application/json,.json" onChange={(event) => setRecoveryFile(event.target.files?.[0] || null)} />{recoveryFile && <small className="selected-file">{recoveryFile.name}</small>}</label>}
        {error && <div className="notice error-notice" role="alert">{error}</div>}
        <button className="button button-primary" type="submit"><KeyRound size={16} />{needsSetup ? 'Create encrypted identity' : 'Unlock group chat'}</button>
      </form>
      <div className="chat-key-notice"><ShieldCheck size={17} /><span>{needsSetup ? 'Your passphrase cannot be reset. Download the encrypted recovery file after setup; losing both means losing access to your chat history.' : 'Use the same passphrase on each device. If you have lost it, the encrypted recovery file is required.'}</span></div>
      {needsSetup && <details className="chat-restore"><summary>Restore an existing encrypted chat identity</summary><p>Choose your recovery file and enter the passphrase that protects it.</p><RestoreForm onRestore={(file, pass) => {
        setRecoveryFile(file);
        unlockWithPassphrase(pass, file);
      }} />
      </details>}
    </section>;
  }

  const waitingForKeys = participants.filter((participant) => !participant.publicKey).length;

  return <section className="group-chat-page">
    <div className="chat-heading-row"><div><p className="eyebrow">MEMBERS & ADMINISTRATORS</p><h1>Group chat</h1><p className="page-description">A shared space for the whole community.</p></div><div className="chat-encryption-status"><span className="chat-lock"><LockKeyhole size={17} /></span><span><strong>End-to-end encrypted</strong><small>Keys stay on your devices</small></span></div></div>
    {error && <div className="notice error-notice" role="alert"><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss">×</button></div>}
    {notice && <div className="notice chat-success-notice" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
    <div className="chat-layout">
      <section className="chat-window" aria-label="Encrypted group messages">
        <header className="chat-window-header"><span className="chat-room-icon"><Users size={17} /></span><span><strong>Community room</strong><small>{participants.length} accounts · encrypted on each device</small></span><button className="icon-button" onClick={() => refresh().catch((cause) => setError(cause.message))} title="Refresh messages" aria-label="Refresh messages"><RefreshCw size={16} /></button></header>
        {waitingForKeys > 0 && <div className="chat-setup-banner"><ShieldCheck size={15} /><span>{waitingForKeys} {waitingForKeys === 1 ? 'account has' : 'accounts have'} not set up chat keys yet and will not receive messages.</span></div>}
        <div className="chat-message-list">
          {messages.length === 0 && <div className="chat-empty"><span><MessageCircle size={21} /></span><strong>Start the conversation</strong><p>Messages are visible only to members who have their chat key when a message is sent.</p></div>}
          {messages.map((message) => <article className={`chat-message ${message.senderId === user.id ? 'chat-message-own' : ''}`} key={message.id}>
            <span className="chat-avatar">{(message.senderName || 'M').split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>
            <div className="chat-message-content"><div className="chat-message-meta"><strong>{message.senderId === user.id ? 'You' : message.senderName}</strong><time>{formatTime(message.createdAt)}</time>{message.firstContact && message.senderId !== user.id && <span className="first-contact">New key</span>}</div><p className={message.decryptError ? 'chat-message-locked' : ''}>{message.decryptError ? `Encrypted message: ${message.decryptError}` : message.text}</p></div>
          </article>)}
        </div>
        <form className="chat-composer" onSubmit={sendMessage}><textarea value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={2000} rows={2} placeholder="Write a message to the group…" aria-label="Message" /><div className="chat-composer-footer"><span><LockKeyhole size={13} /> Encrypted before sending <small>{draft.length}/2000</small></span><button className="button button-primary" type="submit" disabled={!draft.trim() || sending}>{sending ? 'Sending…' : 'Send'}<Send size={15} /></button></div></form>
      </section>
      <aside className="chat-security-panel">
        <div className="chat-security-title"><ShieldCheck size={18} /><h2>Privacy & keys</h2></div>
        <p>Each message is encrypted separately for every member who has set up chat. The server stores ciphertext, timestamps and sender details, but no message content or private keys.</p>
        <div className="chat-security-actions"><button className="button button-outline" onClick={downloadRecovery}><Download size={15} /> Download recovery file</button></div>
        <div className="chat-fingerprint-heading"><strong>Member fingerprints</strong><span>Compare out of band</span></div>
        <div className="chat-fingerprint-list">{participants.filter((participant) => participant.signPublicKey).map((participant) => <div className="chat-fingerprint" key={participant.id}><span className="chat-fingerprint-avatar">{participant.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span><span><strong>{participant.name}{participant.id === user.id ? ' (you)' : ''}</strong><code>{fingerprintLabels[participant.id] || '…'}</code></span></div>)}</div>
        <div className="chat-fingerprint-note"><LockKeyhole size={14} /><span>New sender keys are trusted on first use. Compare a member’s fingerprint through another channel before relying on first-contact messages. A changed key needs re-verification.</span></div>
        <button className="chat-lock-button" onClick={() => setIdentity(null)}><KeyRound size={15} /> Lock chat on this device</button>
      </aside>
    </div>
  </section>;
}

function RestoreForm({ onRestore }) {
  const [file, setFile] = useState(null);
  const [passphrase, setPassphrase] = useState('');
  return <form className="chat-restore-form" onSubmit={(event) => { event.preventDefault(); onRestore(file, passphrase); }}>
    <input type="file" accept="application/json,.json" required onChange={(event) => setFile(event.target.files?.[0] || null)} />
    <input type="password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} minLength="12" required autoComplete="off" placeholder="Recovery passphrase" />
    <button className="button button-outline" type="submit" disabled={!file}>Restore chat identity</button>
  </form>;
}
