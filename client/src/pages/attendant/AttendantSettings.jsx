import { useState, useEffect } from 'react';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import Tabs from '../../components/Tabs';
import { formatDateTime } from '../../utils/format';
import { SOUND_OPTIONS, getSoundPref, setSoundPref, playAlert } from '../../utils/alerts';

function Section({ title, description, children }) {
  return (
    <div className="card section-gap">
      <div className="card-header"><div><h3>{title}</h3>{description && <div className="card-subtitle">{description}</div>}</div></div>
      <div className="card-body">{children}</div>
    </div>
  );
}

function Notice({ msg }) {
  if (!msg) return null;
  return <div className={`alert alert-${msg.type}`} style={{ marginBottom: '14px' }}>{msg.text}</div>;
}

// Settings for toll attendants, limited to what the role needs. Identity and
// gate assignment are managed by an administrator, so they are read-only here.
export default function AttendantSettings() {
  const { theme, setTheme } = useAuth();
  const [profile, setProfile] = useState(null);
  const [phone, setPhone] = useState('');
  const [phoneMsg, setPhoneMsg] = useState(null);
  const [savingPhone, setSavingPhone] = useState(false);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [pwMsg, setPwMsg] = useState(null);
  const [savingPw, setSavingPw] = useState(false);
  const [sound, setSound] = useState(getSoundPref);

  useEffect(() => {
    api.get('/attendant/profile', 'attendant')
      .then(res => { setProfile(res.data.profile); setPhone(res.data.profile.PhoneNumber); })
      .catch(err => console.error('Failed to load profile:', err));
  }, []);

  const savePhone = async (e) => {
    e.preventDefault();
    setPhoneMsg(null); setSavingPhone(true);
    try {
      const res = await api.put('/attendant/profile', { phone }, 'attendant');
      setProfile(p => ({ ...p, PhoneNumber: res.data.phone }));
      setPhoneMsg({ type: 'success', text: 'Phone number updated.' });
    } catch (err) {
      setPhoneMsg({ type: 'danger', text: err.message || 'Failed to update phone number.' });
    } finally {
      setSavingPhone(false);
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    setPwMsg(null);
    if (pw.newPassword !== pw.confirm) {
      setPwMsg({ type: 'danger', text: 'New passwords do not match.' });
      return;
    }
    setSavingPw(true);
    try {
      const res = await api.put('/attendant/change-password', { currentPassword: pw.currentPassword, newPassword: pw.newPassword }, 'attendant');
      setPw({ currentPassword: '', newPassword: '', confirm: '' });
      setPwMsg({ type: 'success', text: res.data.message });
    } catch (err) {
      setPwMsg({ type: 'danger', text: err.message || 'Failed to change password.' });
    } finally {
      setSavingPw(false);
    }
  };

  const chooseSound = (key) => {
    setSound(key);
    setSoundPref(key);
  };

  return (
    <div style={{ maxWidth: '760px' }}>
      <div className="page-head">
        <div>
          <h2>Settings</h2>
          <p>Your staff account and how this booth console behaves</p>
        </div>
      </div>

      <Section title="Staff profile" description="Your name, email, employee number and gate are managed by your administrator.">
        {profile ? (
          <>
            <div className="kv" style={{ marginBottom: 18 }}>
              <div className="kv-row"><span className="k">Name</span><span className="v">{profile.FirstName} {profile.LastName}</span></div>
              <div className="kv-row"><span className="k">Employee number</span><span className="v" style={{ fontFamily: 'monospace' }}>{profile.EmployeeNumber}</span></div>
              <div className="kv-row"><span className="k">Email (sign-in)</span><span className="v">{profile.Email}</span></div>
              <div className="kv-row"><span className="k">Assigned gate</span><span className="v">{profile.GateName ? `${profile.GateName} · ${profile.Province}` : 'Not assigned'}</span></div>
              <div className="kv-row"><span className="k">Last sign-in</span><span className="v">{profile.LastLogin ? formatDateTime(profile.LastLogin) : '—'}</span></div>
            </div>
            <Notice msg={phoneMsg} />
            <form onSubmit={savePhone} style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div className="form-group" style={{ marginBottom: 0, flex: '1 1 220px' }}>
                <label htmlFor="att-phone">Contact phone number</label>
                <p className="field-hint">Used by your supervisor to reach you during a shift.</p>
                <input id="att-phone" className="form-input" value={phone} onChange={(e) => setPhone(e.target.value)} required />
              </div>
              <button type="submit" className="btn btn-primary" disabled={savingPhone || phone === profile.PhoneNumber} id="save-phone-btn">
                {savingPhone ? 'Saving…' : 'Save phone'}
              </button>
            </form>
          </>
        ) : <div className="loading-spinner"><div className="spinner"></div></div>}
      </Section>

      <Section title="Payment alerts" description="Play a sound on this device when an online payment comes in, so you notice it while busy at the booth.">
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
          <Tabs items={SOUND_OPTIONS} value={sound} onChange={chooseSound} label="Payment alert sound" id="sound-tabs" />
          <button type="button" className="btn btn-outline btn-sm" disabled={sound === 'off'}
            onClick={() => playAlert(sound === 'declined' ? 'declined' : 'paid', sound)}>
            Test sound
          </button>
        </div>
        <p className="muted text-sm" style={{ margin: '10px 0 0' }}>
          {sound === 'off' && 'No sounds. Payments still appear on screen.'}
          {sound === 'declined' && 'Two low tones when a wallet payment is declined and the toll must be collected in cash.'}
          {sound === 'all' && 'A short chime for each confirmed payment, and two low tones for a declined one.'}
        </p>
      </Section>

      <Section title="Appearance" description="Choose how the console looks on this device.">
        <div className="theme-options">
          <button className={`theme-option ${theme === 'light' ? 'active' : ''}`} onClick={() => setTheme('light')} type="button">
            <span className="theme-swatch swatch-light" />Light
          </button>
          <button className={`theme-option ${theme === 'dark' ? 'active' : ''}`} onClick={() => setTheme('dark')} type="button">
            <span className="theme-swatch swatch-dark" />Dark
          </button>
        </div>
      </Section>

      <Section title="Security" description="Change the password you use to sign in and clock in.">
        <Notice msg={pwMsg} />
        <form onSubmit={changePassword}>
          <div className="form-group">
            <label htmlFor="att-cur-pw">Current password</label>
            <input id="att-cur-pw" type="password" className="form-input" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} required />
          </div>
          <div className="form-row">
            <div className="form-group">
              <label htmlFor="att-new-pw">New password</label>
              <input id="att-new-pw" type="password" className="form-input" autoComplete="new-password" minLength={8} value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="att-confirm-pw">Confirm new password</label>
              <input id="att-confirm-pw" type="password" className="form-input" autoComplete="new-password" minLength={8} value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} required />
            </div>
          </div>
          <p className="field-hint" style={{ marginBottom: 12 }}>At least 8 characters. If you forget it, ask your administrator to reset it.</p>
          <button type="submit" className="btn btn-primary" disabled={savingPw} id="change-pw-btn">
            {savingPw ? 'Updating…' : 'Change password'}
          </button>
        </form>
      </Section>
    </div>
  );
}
