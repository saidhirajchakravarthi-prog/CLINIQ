import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, LockKeyhole, Mail, Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/useAuth';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(email, password);
      navigate('/dashboard', { replace: true });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Login failed. Please check your credentials and try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-page relative">
      <div className="login-atmosphere absolute inset-0 z-0 flex items-center justify-center" aria-hidden="true" />
      <div className="login-wrapper relative z-10">
        <header className="login-header">
          <div className="login-brand">
            <svg viewBox="0 0 42 42" aria-hidden="true">
              <path d="M21 2.8 37.4 12.2v18.6L21 40.2 4.6 30.8V12.2L21 2.8Z" />
              <path d="m21 8.3 11.6 6.7v13.4L21 35.1 9.4 28.4V15L21 8.3Z" />
              <path d="M15.2 25.9V16.1L21 12.7l5.8 3.4v9.8L21 29.3l-5.8-3.4Z" />
              <circle cx="21" cy="21" r="2.6" />
            </svg>
            <span className="login-brand-copy">
              <strong>CLINIQ</strong>
              <small>Clinical Research Intelligence</small>
            </span>
          </div>
          <p className="login-eyebrow">Protected clinical workspace</p>
          <h1 className="login-title">Sign in to your research account</h1>
          <p className="login-subtitle">
            Authenticated clinical record access requires verified study-scoped credentials.
          </p>
        </header>

        <form className="login-form" onSubmit={handleSubmit}>
          {error && (
            <div role="alert" className="login-alert">
              <LockKeyhole size={14} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
          <div className="login-field-group">
            <label className="login-field-label" htmlFor="login-email">
              Email address
            </label>
            <div className="login-field-wrapper">
              <Mail size={15} className="login-field-icon" aria-hidden="true" />
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@institution.edu"
                className="login-field-input"
                disabled={submitting}
              />
            </div>
          </div>
          <div className="login-field-group">
            <label className="login-field-label" htmlFor="login-password">
              Password
            </label>
            <div className="login-field-wrapper">
              <Lock size={15} className="login-field-icon" aria-hidden="true" />
              <input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••••••"
                className="login-field-input"
                disabled={submitting}
              />
            </div>
          </div>
          <button
            type="submit"
            className="login-submit-button"
            disabled={submitting || !email || !password}
          >
            {submitting ? (
              <>
                <span className="login-spinner" aria-hidden="true" />
                Signing in…
              </>
            ) : (
              <>
                <ArrowRight size={15} className="login-submit-icon" aria-hidden="true" />
                Sign in
              </>
            )}
          </button>
        </form>

        <div className="login-footer">
          <ShieldCheck size={16} aria-hidden="true" />
          <span>
            Session credentials are HTTP-only and never stored in browser storage.
          </span>
        </div>
        <p className="login-redirect">
          Already have access? <Link to="/dashboard">Go to workspace</Link>
        </p>
      </div>
    </div>
  );
}
