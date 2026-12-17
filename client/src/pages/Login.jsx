import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import PasswordField from '../components/PasswordField';
import AuthShell from '../components/AuthShell';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(email, password);
      navigate('/dashboard');
    } catch (err) {
      setError(err.message || 'Login failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      headline="Pay tolls without stopping."
      sub="Keep a prepaid toll wallet topped up with mobile money and every gate you pass is paid automatically, with no cash and no queue."
    >
      <form className="auth-form" onSubmit={handleSubmit}>
        <div>
          <h1>Sign in</h1>
          <p className="lead">Welcome back. Sign in to your motorist account.</p>
        </div>

        {error && <div className="alert alert-danger" role="alert">{error}</div>}

        <div className="form-group">
          <label htmlFor="login-email">Email address</label>
          <p className="field-hint">The email you registered with.</p>
          <input
            id="login-email"
            type="email"
            className="form-input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
        </div>

        <PasswordField
          id="login-password"
          label="Password"
          hint="Your account password."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
        />

        <div className="auth-forgot-row">
          <Link to="/forgot-password">Forgot password?</Link>
        </div>

        <button type="submit" className="btn btn-primary btn-full btn-submit" disabled={loading} id="login-submit">
          {loading ? 'Signing in...' : 'Sign in'}
        </button>

        <p className="auth-alt">
          Don&#39;t have an account? <Link to="/register">Create Account</Link>
        </p>
        <p className="auth-alt quiet">
          Staff: <Link to="/admin/login">Administrator sign-in</Link>
          <span className="sep" aria-hidden="true">·</span>
          <Link to="/attendant/login">Attendant sign-in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
