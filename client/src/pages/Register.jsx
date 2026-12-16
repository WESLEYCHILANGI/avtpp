import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import PasswordField from '../components/PasswordField';
import AuthShell from '../components/AuthShell';

export default function Register() {
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', phone: '', password: '', confirmPassword: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { register } = useAuth();
  const navigate = useNavigate();

  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (form.password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setLoading(true);
    try {
      await register({
        firstName: form.firstName,
        lastName: form.lastName,
        email: form.email,
        phone: form.phone,
        password: form.password,
      });
      navigate('/dashboard');
    } catch (err) {
      setError(err.message || 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      headline="Pay tolls without stopping."
      sub="Create an account, link your vehicle and fund a prepaid toll wallet with mobile money. Tolls are paid automatically as you pass each gate."
    >
      <form className="auth-form auth-form-wide" onSubmit={handleSubmit}>
        <div>
          <h1>Create your account</h1>
          <p className="lead">It takes less than a minute to get started.</p>
        </div>

        {error && <div className="alert alert-danger" role="alert">{error}</div>}

        <div className="form-row">
          <div className="form-group">
            <label htmlFor="reg-first">First Name</label>
            <p className="field-hint">Your first name, as on your ID.</p>
            <input id="reg-first" type="text" className="form-input" value={form.firstName} onChange={update('firstName')} autoComplete="given-name" required />
          </div>
          <div className="form-group">
            <label htmlFor="reg-last">Last Name</label>
            <p className="field-hint">Your surname / family name.</p>
            <input id="reg-last" type="text" className="form-input" value={form.lastName} onChange={update('lastName')} autoComplete="family-name" required />
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="reg-email">Email Address</label>
          <p className="field-hint">You&#39;ll use this to sign in and receive receipts.</p>
          <input id="reg-email" type="email" className="form-input" value={form.email} onChange={update('email')} autoComplete="email" required />
        </div>

        <div className="form-group">
          <label htmlFor="reg-phone">Phone Number</label>
          <p className="field-hint">A Zambian mobile number for alerts and mobile-money top-ups (e.g. +260 97X XXX XXX).</p>
          <input id="reg-phone" type="tel" className="form-input" value={form.phone} onChange={update('phone')} autoComplete="tel" required />
        </div>

        <div className="form-row">
          <PasswordField
            id="reg-pass"
            label="Password"
            hint="At least 8 characters."
            value={form.password}
            onChange={update('password')}
            autoComplete="new-password"
          />
          <PasswordField
            id="reg-confirm"
            label="Confirm Password"
            hint="Re-enter the same password."
            value={form.confirmPassword}
            onChange={update('confirmPassword')}
            autoComplete="new-password"
          />
        </div>

        <button type="submit" className="btn btn-primary btn-full btn-submit" disabled={loading} id="register-submit">
          {loading ? 'Creating Account...' : 'Create Account'}
        </button>

        <p className="auth-alt">
          Already have an account? <Link to="/login">Sign In</Link>
        </p>
      </form>
    </AuthShell>
  );
}
