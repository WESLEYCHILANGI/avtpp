import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../services/api';
import PasswordField from '../components/PasswordField';
import AuthShell from '../components/AuthShell';

// Two steps: request a one-time code (sent to the phone on the account), then
// redeem it together with the new password.
export default function ForgotPassword() {
  const [step, setStep] = useState('request'); // 'request' | 'redeem'
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const requestCode = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setLoading(true);
    try {
      const res = await api.post('/auth/forgot-password', { email });
      setSuccess(res.data.message);
      setCode('');
      setStep('redeem');
    } catch (err) {
      setError(err.message || 'Could not send a reset code. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const redeemCode = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (newPassword !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.post('/auth/reset-password', { email, code, newPassword });
      setSuccess(res.data.message || 'Password reset successfully.');
      setTimeout(() => navigate('/login'), 1800);
    } catch (err) {
      setError(err.message || 'Could not reset password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      headline="Pay tolls without stopping."
      sub="Your prepaid toll wallet, funded by mobile money, pays every gate automatically. Reset your password to get back on the road."
    >
      <form className="auth-form" onSubmit={step === 'request' ? requestCode : redeemCode}>
        <div>
          <h1>Reset password</h1>
          <p className="lead">
            {step === 'request'
              ? 'We will send a reset code to the phone number on your account.'
              : 'Enter the code we sent and choose a new password.'}
          </p>
        </div>

        {error && <div className="alert alert-danger" role="alert">{error}</div>}
        {success && <div className="alert alert-success" role="status">{success}</div>}

        <div className="form-group">
          <label htmlFor="fp-email">Email Address</label>
          <p className="field-hint">The email on your account.</p>
          <input
            id="fp-email"
            type="email"
            className="form-input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            readOnly={step === 'redeem'}
            required
          />
        </div>

        {step === 'redeem' && (
          <>
            <div className="form-group">
              <label htmlFor="fp-code">Reset Code</label>
              <p className="field-hint">The 6-digit code sent to your phone. It expires after 15 minutes.</p>
              <input
                id="fp-code"
                className="form-input mono"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                autoComplete="one-time-code"
                required
              />
            </div>

            <PasswordField
              id="fp-password"
              label="New Password"
              hint="At least 8 characters."
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
            />

            <PasswordField
              id="fp-confirm"
              label="Confirm New Password"
              hint="Re-enter the new password."
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
            />
          </>
        )}

        <button type="submit" className="btn btn-primary btn-full btn-submit" disabled={loading} id="fp-submit">
          {step === 'request'
            ? (loading ? 'Sending...' : 'Send Reset Code')
            : (loading ? 'Resetting...' : 'Reset Password')}
        </button>

        {step === 'redeem' && (
          <p className="auth-alt">
            No code? <button type="button" className="auth-linkbtn" onClick={() => { setStep('request'); setSuccess(''); setError(''); }} id="fp-resend">Send a new one</button>
          </p>
        )}

        <p className="auth-alt">
          Remembered it? <Link to="/login">Back to Login</Link>
        </p>
      </form>
    </AuthShell>
  );
}
