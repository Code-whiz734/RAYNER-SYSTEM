import { useEffect, useState } from 'react';
import zxcvbn from 'zxcvbn';
import { Camera, Check, KeyRound, Moon, Save, Sun, Trash2, UserRound } from 'lucide-react';
import { prepareProfilePicture } from './profileImage.js';

export default function SettingsView({ user, theme, onThemeChange, onSaveProfile, onChangePassword }) {
  const [photo, setPhoto] = useState(user.profilePicture || null);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoChanged, setPhotoChanged] = useState(false);
  const [profileNotice, setProfileNotice] = useState('');
  const [passwordNotice, setPasswordNotice] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const strength = newPassword ? zxcvbn(newPassword, [user.name, user.email, user.phone].filter(Boolean)).score : -1;
  const strengthLabels = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'];

  useEffect(() => {
    if (!photoFile) return undefined;
    const preview = URL.createObjectURL(photoFile);
    setPhoto(preview);
    return () => URL.revokeObjectURL(preview);
  }, [photoFile]);

  async function saveProfile(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      if (photoChanged) fields.profilePicture = photoFile ? await prepareProfilePicture(photoFile) : null;
      const saved = await onSaveProfile(fields);
      if (saved) {
        setPhotoChanged(false);
        setPhotoFile(null);
        setProfileNotice('Your profile was updated.');
      }
    } catch (cause) { setProfileNotice(cause.message); }
  }

  async function changePassword(event) {
    event.preventDefault();
    setPasswordError('');
    setPasswordNotice('');
    if (strength < 2) return setPasswordError('Choose a new password rated at least Fair.');
    const formElement = event.currentTarget;
    const fields = Object.fromEntries(new FormData(event.currentTarget).entries());
    if (fields.newPassword !== fields.confirmPassword) return setPasswordError('The new passwords do not match.');
    delete fields.confirmPassword;
    const saved = await onChangePassword(fields);
    if (saved) {
      formElement.reset();
      setNewPassword('');
      setPasswordNotice('Password changed successfully.');
    }
  }

  return <section className="settings-page">
    <div className="page-heading"><div><p className="eyebrow">ACCOUNT PREFERENCES</p><h1>Settings.</h1><p className="page-description">Manage your profile, sign-in details, and appearance.</p></div></div>
    <section className="settings-section profile-settings">
      <div className="settings-section-heading"><span className="settings-icon"><UserRound size={18} /></span><div><h2>Personal details</h2><p>Update the information on your member account.</p></div></div>
      <form className="settings-profile-form" onSubmit={saveProfile}>
        <div className="settings-photo-control"><span className="settings-photo-preview">{photo ? <img src={photo} alt="Profile" /> : <UserRound size={25} />}</span><div><label className="button button-outline settings-photo-button"><Camera size={15} />Change photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { setPhotoFile(event.target.files?.[0] || null); setPhotoChanged(true); }} /></label>{photo && <button type="button" className="text-button remove-photo-button" onClick={() => { setPhoto(null); setPhotoFile(null); setPhotoChanged(true); }}><Trash2 size={13} /> Remove photo</button>}<small>JPEG, PNG, or WebP. Images are resized before upload.</small></div></div>
        <div className="settings-form-grid"><label>Full name<input name="name" autoComplete="name" required minLength="2" maxLength="80" defaultValue={user.name} /></label><label>Phone number<input name="phone" type="tel" autoComplete="tel" required placeholder="+254 712 345 678" defaultValue={user.phone || ''} /></label><label>Email address<input name="email" type="email" autoComplete="email" required defaultValue={user.email} /></label></div>
        {profileNotice && <div className="settings-feedback" role="status">{profileNotice}</div>}
        <div className="settings-form-actions"><button className="button button-primary" type="submit"><Save size={15} /> Save details</button></div>
      </form>
    </section>
    <section className="settings-section">
      <div className="settings-section-heading"><span className="settings-icon"><KeyRound size={18} /></span><div><h2>Password & security</h2><p>Change your account password. Chat encryption uses its separate passphrase.</p></div></div>
      <form className="settings-password-form" onSubmit={changePassword}>
        <label>Current password<input name="currentPassword" type="password" autoComplete="current-password" required /></label>
        <label>New password<input name="newPassword" type="password" autoComplete="new-password" required minLength="8" maxLength="128" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
        <label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" required minLength="8" maxLength="128" /></label>
        {newPassword && <div className={`password-strength strength-${strength}`} aria-live="polite"><div className="password-strength-track"><span style={{ width: `${(strength + 1) * 20}%` }} /></div><span>Password strength: <strong>{strengthLabels[strength]}</strong></span></div>}
        {passwordError && <div className="notice error-notice" role="alert">{passwordError}</div>}
        {passwordNotice && <div className="settings-feedback" role="status">{passwordNotice}</div>}
        <div className="settings-form-actions"><button className="button button-primary" type="submit"><KeyRound size={15} /> Change password</button></div>
      </form>
    </section>
    <section className="settings-section theme-settings">
      <div className="settings-section-heading"><span className="settings-icon"><Sun size={18} /></span><div><h2>Appearance</h2><p>Choose the theme for this browser.</p></div></div>
      <div className="theme-options" role="group" aria-label="Color theme">
        <button className={`theme-option ${theme === 'light' ? 'selected' : ''}`} aria-pressed={theme === 'light'} onClick={() => onThemeChange('light')}><Sun size={17} /> Light</button>
        <button className={`theme-option ${theme === 'dark' ? 'selected' : ''}`} aria-pressed={theme === 'dark'} onClick={() => onThemeChange('dark')}><Moon size={17} /> Dark</button>
      </div>
      <p className="theme-saved-note"><Check size={14} /> Saved on this device</p>
    </section>
  </section>;
}
