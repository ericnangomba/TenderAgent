import React, { useState } from 'react';
import { LogOut, ShieldCheck, Building2, AlertCircle, CheckCircle2, KeyRound, Trash2 } from 'lucide-react';
import { UpgradeOptions } from './UpgradeOptions';
import type { WorkspaceAccount } from '../lib/access/workspaceAccess';
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from '../lib/supportContact';
import type { AuthState } from './AuthCard';

interface AccountProps {
  isDarkMode: boolean;
  operationsMode?: boolean;
  accessInfo?: WorkspaceAccount | null;
  /** The account has not been read yet: show a loading state, never "no subscription". */
  accessPending?: boolean;
  onAccessChange?: (account: WorkspaceAccount | null) => void;
  auth: AuthState | null;
  onAuthChange: (auth: AuthState | null) => void;
}

type AccountInfo = WorkspaceAccount;

/**
 * Signed-in workspace account view: identity, subscription status and usage.
 * Sign-in/registration lives on the landing page (AuthCard), not here.
 */
export type BillingReturnState = 'checking' | 'activating' | 'activating_slow' | 'unpaid' | 'unavailable';

const WA_PAID_HELP = 'https://wa.me/27798567196?text=Hi%21+I+just+paid+for+TenderAgent+Standard+but+my+plan+isn%27t+showing+as+active+yet.';
const WA_STANDARD = 'https://wa.me/27798567196?text=Hi%21+I%27m+on+the+TenderAgent+Free+plan+and+I%27d+like+to+ask+about+upgrading+to+Standard+%28R250%2Fmonth%29.';

/** Post-checkout return banner. Neutral until the server confirms a real,
 *  matching payment; activation is only ever reported after the server-side
 *  entitlement actually flips (the page reloads before that state renders). */
export const BillingReturnBanner: React.FC<{ isDarkMode: boolean; state: BillingReturnState }> = ({ isDarkMode, state }) => {
  const cls = `rounded-2xl border p-4 text-xs ${isDarkMode ? 'bg-slate-900 border-slate-700 text-slate-300' : 'bg-white border-slate-200 text-slate-600'}`;
  const link = `font-semibold underline`;
  if (state === 'checking') {
    return <div className={cls}><span className="font-semibold">Returned from checkout.</span> Checking your payment status...</div>;
  }
  if (state === 'activating' || state === 'activating_slow') {
    return (
      <div className={cls}>
        <span className="font-semibold">Payment confirmed.</span> Your Standard plan is being activated - this usually takes a moment.
        {state === 'activating_slow' && (
          <> It's taking longer than expected -{' '}
            <a href={WA_PAID_HELP} target="_blank" rel="noopener noreferrer" className={link}>message us on WhatsApp</a>{' '}
            and we'll sort it out.</>
        )}
      </div>
    );
  }
  if (state === 'unpaid') {
    return (
      <div className={cls}>
        <span className="font-semibold">Returned from checkout.</span> We couldn't confirm a payment from that checkout.
        If you didn't finish the payment, start again from Upgrade options below. If you did pay,{' '}
        <a href={WA_PAID_HELP} target="_blank" rel="noopener noreferrer" className={link}>message us on WhatsApp</a>.
      </div>
    );
  }
  return (
    <div className={cls}>
      <span className="font-semibold">Returned from checkout.</span> We couldn't check your payment status just now.
      If you completed a payment, your plan activates automatically once it's confirmed - check back shortly, or{' '}
      <a href={WA_STANDARD} target="_blank" rel="noopener noreferrer" className={link}>message us on WhatsApp</a>.
    </div>
  );
};

export const Account: React.FC<AccountProps> = ({ isDarkMode, auth, onAuthChange, operationsMode = false, onAccessChange, accessInfo, accessPending = false }) => {
  const [info, setInfo] = useState<AccountInfo | null>(null);
  const [accountDeleteOpen, setAccountDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [accountDeleteError, setAccountDeleteError] = useState<string | null>(null);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [profileDelete, setProfileDelete] = useState<'idle' | 'confirm' | 'busy' | 'done' | 'error'>('idle');
  // Admin two-factor enrollment state.
  const [mfa, setMfa] = useState<{ enrolled: boolean; recoveryCodesLeft: number } | null>(null);
  const [mfaStart, setMfaStart] = useState<{ otpauthUri: string; manualKey: string } | null>(null);
  const [mfaQr, setMfaQr] = useState<string | null>(null);
  // QR is drawn in the browser from the otpauth link; the secret never goes to another service.
  React.useEffect(() => {
    let live = true;
    setMfaQr(null);
    if (mfaStart) {
      import('qrcode').then((m) => m.toDataURL(mfaStart.otpauthUri, { width: 220, margin: 2, errorCorrectionLevel: 'M' }))
        .then((u) => { if (live) setMfaQr(u); }).catch(() => undefined);
    }
    return () => { live = false; };
  }, [mfaStart]);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaCodes, setMfaCodes] = useState<string[] | null>(null);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaBusy, setMfaBusy] = useState(false);
  // Return from Paystack hosted checkout (?billing=return&reference=...).
  // The URL alone proves NOTHING (anyone can open it): first ask the server
  // whether a real, matching payment exists, then watch for the signed
  // webhook to activate the plan. No state here ever claims payment from
  // the redirect alone.
  const [billingReturn, setBillingReturn] = useState<BillingReturnState | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('billing') !== 'return') return;
    const reference = params.get('reference') || params.get('trxref') || '';
    let cancelled = false;
    let activationTries = 0;
    let timer: ReturnType<typeof setInterval> | null = null;
    const clearUrl = () => window.history.replaceState(null, '', window.location.pathname);

    const watchActivation = () => {
      timer = setInterval(async () => {
        activationTries++;
        try {
          const r = await fetch('/api/account');
          const d = await r.json().catch(() => null);
          if (d?.account?.entitlement?.effectiveStatus === 'active') {
            if (timer) clearInterval(timer);
            clearUrl();
            window.location.reload();
            return;
          }
        } catch { /* keep polling until the cap */ }
        if (activationTries >= 20 && timer) {
          clearInterval(timer);
          if (!cancelled) setBillingReturn('activating_slow');
          clearUrl();
        }
      }, 3000);
    };

    (async () => {
      setBillingReturn('checking');
      if (!reference) { setBillingReturn('unpaid'); clearUrl(); return; }
      try {
        const r = await fetch(`/api/billing/verify?reference=${encodeURIComponent(reference)}`);
        const d = await r.json().catch(() => null);
        if (cancelled) return;
        if (r.ok && d?.status === 'paid') { setBillingReturn('activating'); watchActivation(); return; }
        if (r.status === 503 || r.status === 502) setBillingReturn('unavailable');
        else setBillingReturn('unpaid');
      } catch {
        if (!cancelled) setBillingReturn('unavailable');
      }
    })();

    return () => { cancelled = true; if (timer) clearInterval(timer); };
  }, []);

  React.useEffect(() => {
    if (!auth?.isAdmin) { setMfa(null); return; }
    fetch('/api/auth/mfa/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.success && setMfa({ enrolled: d.enrolled, recoveryCodesLeft: d.recoveryCodesLeft }))
      .catch(() => setMfa(null));
  }, [auth]);

  const mfaBegin = async () => {
    setMfaBusy(true); setMfaError(null);
    try {
      const r = await fetch('/api/auth/mfa/enroll/start', { method: 'POST' });
      const d = await r.json();
      if (r.ok && d?.success) setMfaStart({ otpauthUri: d.otpauthUri, manualKey: d.manualKey });
      else setMfaError(d?.error === 'mfa_verification_required' ? 'Sign in again with your authenticator before changing two-factor settings.' : (d?.error || 'Could not start setup.'));
    } catch { setMfaError('Could not reach the server.'); }
    finally { setMfaBusy(false); }
  };

  const mfaConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaBusy(true); setMfaError(null);
    try {
      const r = await fetch('/api/auth/mfa/enroll/confirm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: mfaCode.trim() }) });
      const d = await r.json();
      if (r.ok && d?.success) {
        setMfaCodes(d.recoveryCodes);
        setMfaStart(null);
        setMfa({ enrolled: true, recoveryCodesLeft: d.recoveryCodes.length });
      } else {
        setMfaError(d?.error === 'invalid_code' ? 'That code did not match. Check the time on your authenticator device and try again.' : (d?.error || 'Setup failed.'));
      }
    } catch { setMfaError('Could not reach the server.'); }
    finally { setMfaBusy(false); }
  };

  React.useEffect(() => {
    if (!auth) {
      setInfo(null);
      return;
    }
    if (accessInfo !== undefined) { setInfo(accessInfo); return; }
    fetch('/api/account')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.success && setInfo(d.account))
      .catch(() => setInfo(null));
  }, [auth, accessInfo]);

  const logout = async () => {
    setLogoutError(null);
    // The server session must end first: a failed or aborted request leaves
    // the account signed in, and silently reloading would re-auth the
    // dashboard and look like a successful sign-out. Say so explicitly.
    let res: Response;
    try {
      res = await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      setLogoutError('Sign out failed - no connection. You are still signed in.');
      return;
    }
    if (!res.ok) {
      setLogoutError('Sign out failed on the server. You are still signed in - please try again.');
      return;
    }
    // No account data may outlive the session on this device: purge this app's
    // CacheStorage entries (legacy service-worker builds cached /api/ GETs,
    // including the company profile) and reload for a clean in-memory slate.
    try {
      if (navigator.serviceWorker?.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CACHES' });
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        // Only tenderagent-* keys are ours; other same-origin tooling is left alone.
        await Promise.all(keys.filter((k) => k.startsWith('tenderagent-')).map((k) => caches.delete(k)));
      }
    } catch {
      // Best effort - the reload below still drops all in-memory state.
    }
    onAuthChange(null);
    window.location.reload();
  };

  const deleteAccount = async () => {
    setDeleteBusy(true); setAccountDeleteError(null);
    try {
      const res = await fetch('/api/account', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: deletePassword, confirmation: deleteConfirmation }) });
      setDeletePassword('');
      const data = await res.json();
      if (!res.ok) {
        const messages: Record<string, string> = {
          reauthentication_failed: 'Password not accepted. Nothing was deleted.',
          billing_resolution_required: `This account has external billing records. Resolve cancellation and record handling with support (${SUPPORT_EMAIL}) before deleting. Nothing was deleted.`,
          too_many_attempts: 'Too many attempts. Wait ten minutes and try again.',
          deletion_outcome_unconfirmed: `Deletion status could not be confirmed. Do not repeat it yet; ask support (${SUPPORT_EMAIL}) to check the account.`,
        };
        setAccountDeleteError(messages[data.error] || 'Account deletion did not finish. Check your connection and account status before retrying.');
        return;
      }
      try {
        navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_CACHES' });
        if ('caches' in window) await Promise.all((await caches.keys()).filter(k => k.startsWith('tenderagent-')).map(k => caches.delete(k)));
      } catch { /* reload clears in-memory page state */ }
      onAuthChange(null); window.location.reload();
    } catch { setDeletePassword(''); setAccountDeleteError('Deletion status could not be confirmed. Check your connection and account status before retrying.'); }
    finally { setDeleteBusy(false); }
  };

  const deleteProfile = async () => {
    setProfileDelete('busy');
    try {
      const res = await fetch('/api/profile', { method: 'DELETE' });
      if (!res.ok) {
        setProfileDelete('error');
        return;
      }
      setProfileDelete('done');
      // Reload so no view keeps showing the erased profile from memory.
      setTimeout(() => window.location.reload(), 1200);
    } catch {
      setProfileDelete('error');
    }
  };

  if (!auth) return null;

  const card = `rounded-2xl border p-6 ${isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-sm'}`;

  const status = info?.entitlement?.effectiveStatus || 'none';
  const statusLabel: Record<string, string> = {
    none: 'No active subscription', active: 'Subscription active', past_due: 'Payment outstanding', cancelled: 'Subscription cancelled',
  };
  const mfaCard = auth.isAdmin ? (

  <div className={card}>
    <h3 className={`text-sm font-bold uppercase mb-3 flex items-center gap-2 ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
      <ShieldCheck className="w-4 h-4 text-emerald-600" /> Two-factor sign-in (admin)
    </h3>
    {mfa?.enrolled && !mfaCodes ? (
      <p className={`text-xs ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
        Two-factor sign-in is <strong>on</strong> for this admin account. Recovery codes remaining: {mfa.recoveryCodesLeft}.
        {mfa.recoveryCodesLeft <= 2 ? ' Re-enroll to generate fresh recovery codes.' : ''}
      </p>
    ) : !mfaStart && !mfaCodes ? (
      <>
        <p className={`text-xs leading-relaxed mb-3 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
          Admin tools stay locked until two-factor is set up. You will need an authenticator app (for example Google Authenticator, Microsoft Authenticator or 1Password) on your phone.
        </p>
        <button onClick={mfaBegin} disabled={mfaBusy} className="text-xs px-3 py-2 rounded-lg bg-emerald-700 text-white font-semibold disabled:opacity-60">
          {mfaBusy ? 'Preparing...' : 'Set up two-factor sign-in'}
        </button>
      </>
    ) : null}
    {mfaStart && (
      <form onSubmit={mfaConfirm} className="space-y-3">
        <p className={`text-xs leading-relaxed ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
          Add this account to your authenticator app, then enter the 6-digit code it shows:
        </p>
        {mfaQr && (
          <div>
            <img src={mfaQr} alt="Scan this QR code with your authenticator app" width={220} height={220} className="rounded-lg border bg-white" />
            <p className={`text-xs mt-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>Scan with your authenticator app. Or type the key below.</p>
          </div>
        )}
        <div className={`text-xs break-all rounded-lg p-3 font-mono ${isDarkMode ? 'bg-slate-900 text-slate-300' : 'bg-slate-50 text-slate-700'}`}>
          <div className="mb-1"><strong>Key:</strong> {mfaStart.manualKey}</div>
          <div className="break-all"><strong>Link:</strong> {mfaStart.otpauthUri}</div>
        </div>
        <label className="block text-xs">
          6-digit code
          <input required inputMode="numeric" autoComplete="one-time-code" value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} className="block w-full mt-1 p-2 rounded border bg-white text-slate-900" placeholder="123456" />
        </label>
        <div className="flex gap-3">
          <button type="submit" disabled={mfaBusy} className="text-xs px-3 py-2 rounded-lg bg-emerald-700 text-white font-semibold disabled:opacity-60">{mfaBusy ? 'Checking...' : 'Confirm and activate'}</button>
          <button type="button" disabled={mfaBusy} className="text-xs px-3 py-2 rounded-lg border" onClick={() => { setMfaStart(null); setMfaCode(''); setMfaError(null); }}>Cancel</button>
        </div>
      </form>
    )}
    {mfaCodes && (
      <div>
        <p className={`text-xs font-semibold mb-2 ${isDarkMode ? 'text-amber-300' : 'text-amber-700'}`}>
          Two-factor is now ON. Save these one-time recovery codes somewhere safe - they are shown only once and each works once if you lose your phone.
        </p>
        <div className={`grid grid-cols-2 gap-1 text-xs font-mono rounded-lg p-3 mb-2 ${isDarkMode ? 'bg-slate-900 text-slate-300' : 'bg-slate-50 text-slate-700'}`}>
          {mfaCodes.map((c) => <div key={c}>{c}</div>)}
        </div>
        <button className="text-xs px-3 py-2 rounded-lg border" onClick={() => setMfaCodes(null)}>I have saved them</button>
      </div>
    )}
    {mfaError && <p role="alert" className={`text-xs mt-3 ${isDarkMode ? 'text-amber-300' : 'text-amber-700'}`}>{mfaError}</p>}
  </div>
  ) : null;

  if (operationsMode) return <div className="max-w-2xl mx-auto space-y-6"><section className={card}>
    <h2 className="font-display text-xl font-semibold">Operator account</h2>
    <p className="text-sm mt-3 break-words">{auth?.email}</p>
    <p className="text-sm text-stone-600 mt-2">Administrator access is assigned to your account ID. No company registration, bidder profile or paid subscription is required to use operations controls.</p>
    <p className="text-xs mt-3 break-all text-stone-500">Account ID {auth?.userId}</p>
    <button onClick={logout} className="mt-4 rounded-lg border px-4 py-2 text-sm">Sign out</button>
    {logoutError && <p role="alert" className="text-red-700 text-sm mt-3">{logoutError}</p>}
  </section>{mfaCard}</div>;
  return (
    <div className="max-w-2xl mx-auto space-y-6">
      {billingReturn && <BillingReturnBanner isDarkMode={isDarkMode} state={billingReturn} />}
      <div className={card}>
        <div className="flex flex-col sm:flex-row items-start justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`p-2.5 rounded-xl ${isDarkMode ? 'bg-emerald-500/10' : 'bg-emerald-50'}`}>
              <Building2 className={`w-5 h-5 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`} />
            </div>
            <div className="min-w-0">
              <h2 className={`text-lg font-bold break-all ${isDarkMode ? 'text-slate-100' : 'text-slate-900'}`}>{auth.email}</h2>
              <p className={`text-xs ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>Workspace {auth.tenantId.slice(0, 8)}</p>
            </div>
          </div>
          <button
            onClick={logout}
            className={`shrink-0 flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${isDarkMode ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'}`}
          >
            <LogOut className="w-3.5 h-3.5" /> Sign out
          </button>
        </div>
        {logoutError && (
          <p role="alert" className={`mt-3 text-xs font-medium ${isDarkMode ? 'text-amber-300' : 'text-amber-700'}`}>
            {logoutError}
          </p>
        )}

        {/* Workspace identifiers: the operator copies their own user ID into
            the deployment environment (ADMIN_USER_IDS) to manage platform
            settings. Own IDs only - no one else's are shown anywhere. */}
        <details className={`mt-4 pt-4 border-t ${isDarkMode ? 'border-slate-800' : 'border-slate-100'}`}>
          <summary className={`cursor-pointer select-none flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`}>
            <KeyRound className="w-3.5 h-3.5" />
            Support details
          </summary>
          <p className={`mt-2 text-[11px] ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`}>
            Quote these if you ever need help with your workspace.
          </p>
          <dl className={`mt-1 text-xs space-y-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
            <div className="flex gap-2"><dt className="w-20 shrink-0">User ID</dt><dd className="font-mono break-all">{auth.userId}</dd></div>
            <div className="flex gap-2"><dt className="w-20 shrink-0">Tenant ID</dt><dd className="font-mono break-all">{auth.tenantId}</dd></div>
            <div className="flex gap-2"><dt className="w-20 shrink-0">Support</dt><dd className="break-all"><a className="underline underline-offset-2" href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a></dd></div>
          </dl>
        </details>
      </div>

      <div className={card}>
        <div className="flex items-center gap-2.5 mb-4">
          <ShieldCheck className={`w-5 h-5 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`} />
          <h3 className={`text-sm font-bold uppercase tracking-wider ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>Access and billing</h3>
        </div>
        <div className="flex items-center gap-2.5">
          {accessPending
            ? <span className={`w-2 h-2 rounded-full animate-pulse ${isDarkMode ? 'bg-slate-500' : 'bg-stone-300'}`} aria-hidden="true" />
            : status === 'active'
              ? <CheckCircle2 className={`w-4 h-4 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`} />
              : <AlertCircle className={`w-4 h-4 ${isDarkMode ? 'text-amber-400' : 'text-amber-600'}`} />}
          <span className={`text-sm font-medium ${isDarkMode ? 'text-slate-200' : 'text-slate-800'}`} aria-live="polite">
            {accessPending
              ? 'Checking your plan...'
              : info?.freemium ? 'Free plan' : info?.entitlement?.planId === 'test_cohort' ? (status === 'active' ? 'Free access active' : 'No active subscription') : statusLabel[status] || status}
          </span>
        </div>
        {info?.freemium?.resetsAt && (
          <p className={`text-xs mt-2 ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>
            Free analyses reset {new Date(info.freemium.resetsAt).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
        )}
        {!info?.freemium && info?.entitlement?.currentPeriodEnd && status === 'active' && (
          <p className={`text-xs mt-2 ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>
            Access ends {new Date(info.entitlement.currentPeriodEnd).toLocaleString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })}
          </p>
        )}
        {!accessPending && (info?.paymentsAvailable
          ? <p className="text-xs mt-3 text-slate-500">Card payments are handled on Paystack's secure page. TenderAgent never sees your card details.</p>
          : info ? <p className="text-xs mt-3 text-slate-500">Real payments are not connected. No card is collected and no paid subscription starts.</p> : null)}
        {(info?.freemium || info?.entitlement?.planId === 'test_cohort') && <p className="text-xs mt-2 text-slate-500">Public or synthetic documents only. No paid searches. The exact analysis engine the server used is shown on every result. Check the source tender before relying on results.</p>}
        {(info?.freemium || info?.allowances) && info && (
          <div className={`mt-4 pt-4 border-t ${isDarkMode ? 'border-slate-800' : 'border-slate-100'}`}>
            <p className={`text-xs font-semibold uppercase tracking-wider mb-2 ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>Usage this month</p>
            <div className={`grid grid-cols-2 gap-3 text-sm ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
              <div className={`rounded-xl p-3 ${isDarkMode ? 'bg-slate-950' : 'bg-slate-50'}`}>
                <div className="text-lg font-bold">{info.usage?.analyses ?? 0}<span className={`text-xs font-normal ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`}> / {info.freemium ? info.freemium.includedAnalyses : info.allowances!.includedAnalyses}</span></div>
                <div className={`text-xs ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>RFP analyses</div>
              </div>
              <div className={`rounded-xl p-3 ${isDarkMode ? 'bg-slate-950' : 'bg-slate-50'}`}>
                {info.freemium ? (
                  <>
                    <div className="text-lg font-bold">0</div>
                    <div className={`text-xs ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>Live tender lookups not included on the Free plan</div>
                  </>
                ) : (
                  <>
                    <div className="text-lg font-bold">{info.usage?.serpapiLookups ?? 0}<span className={`text-xs font-normal ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`}> / {info.allowances!.includedSerpapiLookups}</span></div>
                    <div className={`text-xs ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>Live tender lookups</div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {info?.freemium && <UpgradeOptions isDarkMode={isDarkMode} paymentsAvailable={Boolean(info?.paymentsAvailable)} />}

      <div className={card}>
        <div className="flex items-center gap-2.5 mb-4">
          <Trash2 className={`w-5 h-5 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`} />
          <h3 className={`text-sm font-bold uppercase tracking-wider ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>Your data</h3>
        </div>
        <p className={`text-xs leading-relaxed mb-2 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
          Profile and bid drafts stay saved until you delete them. Analyses are not kept on the server after they are returned.
        </p>
        <details className={`text-xs leading-relaxed mb-4 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
          <summary className="cursor-pointer font-semibold">Exactly what is kept, and what you can delete</summary>
          <p className="mt-2">
            Your company profile and bid drafts stay saved until you delete them - there is no automatic expiry.
            Tender analyses are returned to this browser view without a saved server-side analysis history. Leaving or reloading the view loses that result. Evidence notes you add to a requirement stay saved with that draft until you delete the
            draft. Bid drafts can be deleted one by one from the Bid Readiness view.
          </p>
        </details>
        {profileDelete === 'done' ? (
          <p className={`text-xs font-medium ${isDarkMode ? 'text-emerald-400' : 'text-emerald-700'}`}>
            Saved company profile deleted.
          </p>
        ) : profileDelete === 'confirm' || profileDelete === 'busy' ? (
          <div className={`rounded-xl p-3 ${isDarkMode ? 'bg-slate-950' : 'bg-slate-50'}`}>
            <p className={`text-xs mb-3 ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
              Delete your saved company profile now? This cannot be undone. Your account and sign-in stay active.
            </p>
            <div className="flex gap-2">
              <button
                onClick={deleteProfile}
                disabled={profileDelete === 'busy'}
                className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {profileDelete === 'busy' ? 'Deleting...' : 'Yes, delete my profile'}
              </button>
              <button
                onClick={() => setProfileDelete('idle')}
                disabled={profileDelete === 'busy'}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${isDarkMode ? 'bg-slate-800 text-slate-300' : 'bg-slate-200 text-slate-700'}`}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <button
              onClick={() => setProfileDelete('confirm')}
              className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${isDarkMode ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'}`}
            >
              Delete saved company profile
            </button>
            {profileDelete === 'error' && (
              <span className={`text-xs ${isDarkMode ? 'text-amber-300' : 'text-amber-700'}`}>Delete failed - please try again.</span>
            )}
          </div>
        )}
      </div>
      {mfaCard}
      {info?.accountDeletionAvailable && (
        <div className={card}>
          <h3 className={`text-sm font-bold uppercase mb-3 ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>Delete account</h3>
          <p className={`text-xs leading-relaxed mb-4 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>Deletes your sign-in, all sessions, saved company profile, all bid drafts and evidence notes, saved training examples/jobs, and app usage/test-access records. This cannot be undone. It does not recall exports or erase provider recovery copies immediately. External billing records must be resolved first.</p>
          {!accountDeleteOpen ? <button className="text-xs px-3 py-2 rounded-lg bg-red-600 text-white" onClick={() => setAccountDeleteOpen(true)}>Delete my account</button> : (
            <form onSubmit={e => { e.preventDefault(); void deleteAccount(); }} className="space-y-3">
              <label className="block text-xs">Current password<input type="password" autoComplete="current-password" required value={deletePassword} onChange={e => setDeletePassword(e.target.value)} className="block w-full mt-1 p-2 rounded border bg-white text-slate-900" /></label>
              <label className="block text-xs">Type DELETE MY ACCOUNT<input required value={deleteConfirmation} onChange={e => setDeleteConfirmation(e.target.value)} className="block w-full mt-1 p-2 rounded border bg-white text-slate-900" /></label>
              <div className="flex gap-3"><button type="submit" disabled={deleteBusy || deleteConfirmation !== 'DELETE MY ACCOUNT'} className="text-xs px-3 py-2 rounded-lg bg-red-600 disabled:opacity-50 text-white">{deleteBusy ? 'Deleting...' : 'Permanently delete account'}</button><button type="button" disabled={deleteBusy} className="text-xs px-3 py-2 rounded-lg border" onClick={() => { setAccountDeleteOpen(false); setDeletePassword(''); setDeleteConfirmation(''); setAccountDeleteError(null); }}>Cancel</button></div>
            </form>
          )}
          {accountDeleteError && <p role="alert" className="text-xs mt-3 text-amber-600">{accountDeleteError}</p>}
        </div>
      )}
    </div>
  );
};
