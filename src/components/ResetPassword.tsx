import React, { useState } from 'react';
import { AlertCircle, KeyRound, Loader2, MailCheck } from 'lucide-react';

interface Props {
  /** 'request' asks for a reset link; 'confirm' sets a new password from an emailed token. */
  mode: 'request' | 'confirm';
  /** The token from the emailed link (confirm mode only). */
  token?: string;
  /** Back to the sign-in landing. */
  onDone: () => void;
}

/**
 * Password-reset screens for signed-out visitors. Shown only when the server
 * reports the journey on via /api/health (the endpoints are mounted in the
 * same gated step), so these forms never point at a 404.
 *
 * The request step always shows the same confirmation whether or not the
 * address is registered - the screen must not undo the server's
 * no-enumeration guarantee. The confirm step never signs the user in: a
 * successful reset revokes every session, so the next step is a normal
 * sign-in with the new password.
 */
export const ResetPassword: React.FC<Props> = ({ mode, token = '', onDone }) => {
  const [view, setView] = useState<'request' | 'confirm'>(mode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [changed, setChanged] = useState(false);

  const input = 'w-full px-4 py-2.5 rounded-lg border border-stone-300 bg-white text-sm text-stone-900 outline-none transition-colors focus:border-emerald-700 placeholder:text-stone-400';
  const label = 'block text-xs font-semibold uppercase tracking-wider mb-1.5 text-stone-500';

  const requestLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/password-reset/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          data.error === 'reset_email_recently_sent' ? 'A reset email was sent recently. Please wait a minute and check your inbox.'
          : data.error === 'too_many_attempts' ? 'Too many attempts. Please wait a while and try again.'
          : data.error === 'valid email required' ? 'Enter a valid email address.'
          : 'Something went wrong. Please try again.',
        );
        return;
      }
      // Same screen whether or not the address is registered.
      setRequested(true);
    } catch {
      setError('Network error. Please check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const confirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== repeat) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth/password-reset/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        if (data.error === 'invalid_or_expired_token') {
          setError('This reset link is invalid or has expired. Request a new one below.');
          return;
        }
        setError(typeof data.error === 'string' ? data.error : 'Something went wrong. Please try again.');
        return;
      }
      setChanged(true);
    } catch {
      setError('Network error. Please check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FBFAF7] flex items-center justify-center px-4">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-8 shadow-sm">
        <div className="flex items-center gap-2 mb-6">
          <KeyRound className="h-5 w-5 text-emerald-800" />
          <h1 className="text-lg font-semibold text-stone-900">Reset your password</h1>
        </div>

        {view === 'request' && !requested && (
          <form onSubmit={requestLink} className="space-y-4">
            <p className="text-sm text-stone-600">
              Enter your account email and we will send you a reset link.
            </p>
            <div>
              <label className={label} htmlFor="reset-email">Email</label>
              <input id="reset-email" className={input} type="email" required autoComplete="email"
                value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.co.za" />
            </div>
            {error && (
              <p className="flex items-start gap-2 text-sm text-red-700"><AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />{error}</p>
            )}
            <button type="submit" disabled={busy}
              className="w-full rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-60">
              {busy ? <Loader2 className="h-4 w-4 animate-spin inline" /> : 'Send reset link'}
            </button>
            <button type="button" onClick={onDone} className="w-full text-sm text-stone-500 hover:text-stone-700">
              Back to sign in
            </button>
          </form>
        )}

        {view === 'request' && requested && (
          <div className="space-y-4">
            <p className="flex items-start gap-2 text-sm text-stone-700">
              <MailCheck className="h-5 w-5 mt-0.5 shrink-0 text-emerald-700" />
              If an account exists for that email, a reset link is on its way. The link works once and expires after an hour.
            </p>
            <button type="button" onClick={onDone}
              className="w-full rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-900">
              Back to sign in
            </button>
          </div>
        )}

        {view === 'confirm' && !changed && (
          <form onSubmit={confirmReset} className="space-y-4">
            <div>
              <label className={label} htmlFor="reset-new">New password</label>
              <input id="reset-new" className={input} type="password" required autoComplete="new-password"
                value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 10 characters" />
            </div>
            <div>
              <label className={label} htmlFor="reset-repeat">Repeat new password</label>
              <input id="reset-repeat" className={input} type="password" required autoComplete="new-password"
                value={repeat} onChange={(e) => setRepeat(e.target.value)} placeholder="Same password again" />
            </div>
            {error && (
              <p className="flex items-start gap-2 text-sm text-red-700"><AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />{error}</p>
            )}
            <button type="submit" disabled={busy}
              className="w-full rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-60">
              {busy ? <Loader2 className="h-4 w-4 animate-spin inline" /> : 'Set new password'}
            </button>
            {error?.includes('invalid or has expired') && (
              <button type="button" onClick={() => { setView('request'); setError(null); }}
                className="w-full text-sm text-emerald-800 hover:text-emerald-900 font-medium">
                Request a new link
              </button>
            )}
            <button type="button" onClick={onDone} className="w-full text-sm text-stone-500 hover:text-stone-700">
              Back to sign in
            </button>
          </form>
        )}

        {view === 'confirm' && changed && (
          <div className="space-y-4">
            <p className="text-sm text-stone-700">
              Your password has been changed. Every signed-in device was signed out; sign in again with your new password.
            </p>
            <button type="button" onClick={onDone}
              className="w-full rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-900">
              Sign in
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
