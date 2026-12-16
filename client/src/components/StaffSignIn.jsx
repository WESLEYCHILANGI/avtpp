import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import AuthShell from './AuthShell';

// Each staff role has its own sign-in screen and route; nothing on one screen
// links to or names the other.
const ROLE_CONFIG = {
  admin: {
    after: '/admin',
    fallbackError: 'Invalid admin credentials.',
    headline: 'Administration console',
    sub: 'Network operations, revenue and staff management for the National Road Fund Agency.',
    lead: 'Use your administrator account to continue.',
  },
  attendant: {
    after: '/attendant',
    fallbackError: 'Sign in failed.',
    headline: 'Lane console',
    sub: 'Process vehicles and collect tolls at your toll plaza.',
    lead: 'Use your attendant account to continue.',
  },
};

const EyeIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const EyeOffIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
    <line x1="1" y1="1" x2="23" y2="23" />
  </svg>
);

/**
 * Staff sign-in form used by AdminLogin and AttendantLogin.
 * notice: optional node rendered above the form fields (e.g. the end-of-shift summary).
 */
export default function StaffSignIn({ role, notice }) {
  const cfg = ROLE_CONFIG[role];
  const navigate = useNavigate();
  const { adminLogin, attendantLogin } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showResetNote, setShowResetNote] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (role === 'admin') await adminLogin(email, password);
      else await attendantLogin(email, password);
      navigate(cfg.after);
    } catch (err) {
      setError(err.message || cfg.fallbackError);
    } finally {
      setLoading(false);
    }
  };

  const idp = role; // id prefix: admin-* / attendant-*
  const submitId = role === 'admin' ? 'admin-login-submit' : 'attendant-login-submit';

  return (
    <AuthShell headline={cfg.headline} sub={cfg.sub}>
      <form className="auth-form" onSubmit={handleSubmit}>
        <div>
          <h1>Sign in</h1>
          <p className="lead">{cfg.lead}</p>
        </div>

        {notice}

        {error && <div className="alert alert-danger" role="alert">{error}</div>}

        <div className="form-group">
          <label htmlFor={`${idp}-email`}>Work email</label>
          <input
            id={`${idp}-email`}
            type="email"
            className="form-input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            required
          />
        </div>

        <div className="form-group">
          <div className="row-between auth-label-row">
            <label htmlFor={`${idp}-password`}>Password</label>
            <button
              type="button"
              className="auth-linkbtn"
              aria-expanded={showResetNote}
              aria-controls="staff-reset-note"
              onClick={() => setShowResetNote((s) => !s)}
            >
              Forgot password?
            </button>
          </div>
          <div className="password-wrapper">
            <input
              id={`${idp}-password`}
              type={showPassword ? 'text' : 'password'}
              className="form-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowPassword((s) => !s)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOffIcon /> : <EyeIcon />}
            </button>
          </div>
        </div>

        {showResetNote && (
          <p className="auth-note" id="staff-reset-note" role="status">
            {role === 'admin'
              ? 'Administrator passwords are reset by another administrator.'
              : 'Your password is reset by an administrator. Contact your supervisor.'}
          </p>
        )}

        <button type="submit" className="btn btn-primary btn-full btn-submit" disabled={loading} id={submitId}>
          {loading ? 'Signing in...' : 'Sign in'}
        </button>
      </form>
    </AuthShell>
  );
}
