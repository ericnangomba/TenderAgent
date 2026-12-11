import React, { useEffect, useState } from 'react';
import type { PilotAccount, PilotCampaign, PilotChange } from '../lib/server/betaPilot';

/**
 * Private operator view, admin-gated on every request. The pilot campaign is
 * concluded: this panel is now a READ-ONLY historical record (campaign
 * window, per-account outcome and the audit change log). Live onboarding
 * controls (start, issue, revoke) were retired with the campaign; the
 * server-side audit history is preserved untouched.
 */
/** What the operator removal record keeps after the account row is gone. */
type RemovedAccount = { id: string; email: string; companyName: string; removedAt: string; removedByEmail: string };

const formatTime = (value: string) => new Date(value).toLocaleString('en-ZA', { day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', timeZoneName:'short' });

export function BetaPanel() {
  const [data, setData] = useState<{ campaign: PilotCampaign | null; accounts: PilotAccount[]; changes: PilotChange[]; legacyConfigured: boolean } | null>(null);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const refresh = async (q = query) => {
    const response = await fetch(`/api/admin/beta?q=${encodeURIComponent(q)}`);
    if (!response.ok) throw new Error('Account history could not be loaded. Check your operator sign-in and retry.');
    const next = await response.json().catch(() => { throw new Error('Account history could not be read. Refresh to retry.'); });
    setData(next); setLastUpdated(new Date().toLocaleTimeString());
  };
  useEffect(() => { refresh('').catch(error => setMessage(error.message)); }, []);
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible' && !busy) refresh().catch(() => setMessage('Automatic refresh failed. Last shown status may be out of date.')); }, 30000);
    return () => window.clearInterval(timer);
  }, [query, busy]);
  const [removeTarget, setRemoveTarget] = useState<PilotAccount | null>(null);
  const [removeConfirm, setRemoveConfirm] = useState('');
  const [removing, setRemoving] = useState(false);
  const [removed, setRemoved] = useState<RemovedAccount[]>([]);
  const loadRemoved = async () => {
    const response = await fetch('/api/admin/accounts/removed');
    if (!response.ok) return;
    const next = await response.json().catch(() => null);
    if (next?.success) setRemoved(next.removed);
  };
  useEffect(() => { loadRemoved().catch(() => undefined); }, []);
  const removeAccount = async () => {
    if (!removeTarget) return;
    setRemoving(true); setMessage('');
    try {
      const response = await fetch('/api/admin/accounts/remove', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: removeTarget.userId, tenantId: removeTarget.tenantId, confirmation: removeConfirm }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) {
        setMessage(result?.error === 'confirmation_must_name_the_account' ? 'Type the account email exactly to confirm.'
          : result?.error === 'cannot_remove_own_account' ? 'You cannot remove your own account.'
          : result?.error === 'last_admin_account' ? 'This is the last administrator account, so it cannot be removed. Give another account the admin role first.'
          : result?.error === 'billing_resolution_required' ? 'This account has a paid subscription. Resolve the billing side before removing it.'
          : 'The account could not be removed. Nothing was changed.');
        return;
      }
      setMessage(`Removed ${result.removed.companyName} (${result.removed.email}).`);
      setRemoveTarget(null); setRemoveConfirm('');
      await refresh('');
      await loadRemoved();
    } finally { setRemoving(false); }
  };
  const open = data?.campaign && Date.now() >= Date.parse(data.campaign.startsAt) && Date.now() < Date.parse(data.campaign.endsAt);
  return <section className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
    <h3 className="font-display text-xl font-semibold">Accounts and activity</h3>
    <p className="text-sm text-stone-600">Registered accounts and operator activity. Read-only: no access is granted here. Every signed-in account gets the free monthly baseline automatically.</p>
    <div className="bg-emerald-50 border border-emerald-100 rounded-lg p-3 space-y-2">
      <h4 className="text-sm font-semibold">Admin notifications</h4>
      <p className="text-xs text-stone-600">Confirmed activity from the server. No external email. {lastUpdated ? `Last checked ${lastUpdated}.` : 'Loading status...'}</p>
      {!data?.changes?.length && <p className="text-sm">No activity recorded yet.</p>}
      {data?.changes?.slice(0,5).map((change,index) => <p key={index} className="text-xs break-words">{formatTime(change.at)} - {change.action.endsWith('_failed') ? 'Operator action not confirmed; check status before retrying' : change.action === 'redeemed' ? 'Access granted after code redemption' : change.action === 'revoked' ? 'Access revoked' : change.action === 'code_issued' ? 'Code issued; awaiting redemption' : 'Campaign started'}{change.userId ? `: ${data.accounts.find(a => a.userId === change.userId)?.email || change.userId}` : ''}</p>)}
    </div>
    {message && <p role="status" className="text-sm bg-stone-100 rounded-lg p-3 break-words">{message}</p>}
    {data?.legacyConfigured ? <p role="alert" className="text-sm text-amber-800">An older deployment campaign is configured. Operator setup must be reconciled before any new campaign is considered.</p> : null}
    <form className="flex flex-col sm:flex-row gap-2" onSubmit={e => { e.preventDefault(); setBusy(true); refresh().catch(error => setMessage(error.message)).finally(() => setBusy(false)); }}>
      <input aria-label="Find registered account" value={query} onChange={e => setQuery(e.target.value)} maxLength={100} placeholder="Email or company name" className="border rounded-lg p-2 min-w-0 flex-1" />
      <button disabled={busy} className="border rounded-lg px-3 py-2">Search / refresh status</button>
    </form>
    <p className="text-xs text-stone-500">Status refreshes every 30 seconds while this panel is visible. Up to 50 registered accounts.</p>
    <div className="space-y-2 max-h-80 overflow-auto">
      {data?.accounts.map(account => <div key={account.userId} className="w-full border rounded-lg p-3 text-left break-words">
        <span className="block font-medium">{account.companyName}</span><span className="block text-sm">{account.email}</span>
        <span className="block text-xs mt-1">Usage {account.analyses}/20 analyses, {account.lookups}/0 paid lookups. Saved profile: {account.hasSavedProfile ? 'yes' : 'no'}.</span>
        <span className="block text-xs mt-1">Source: {account.signupRef ? `Enquiry ${account.signupRef}` : 'no tracked source'}</span>
        <span className="block text-xs mt-1">{account.redeemedAt ? `Redeemed ${formatTime(account.redeemedAt)}; current stored status: ${account.status}` : account.issuedAt ? 'Code issued; awaiting redemption' : `Registered; access status: ${account.status}`}</span>
        <button type="button" onClick={() => { setRemoveTarget(account); setRemoveConfirm(''); setMessage(''); }} className="mt-2 text-xs px-3 py-1.5 rounded-lg border border-red-300 text-red-700">Remove account</button>
      </div>)}
    </div>
    {removeTarget && <div className="border border-red-300 rounded-lg p-3 space-y-2">
      <p className="text-sm font-semibold break-words">Remove {removeTarget.companyName} ({removeTarget.email})?</p>
      <p className="text-xs text-stone-600">This deletes the account and its workspace data and cannot be undone. A removal record naming the account is kept. Type the account email to confirm.</p>
      <input aria-label="Type the account email to confirm removal" value={removeConfirm} onChange={e => setRemoveConfirm(e.target.value)} placeholder={removeTarget.email} className="border rounded-lg p-2 w-full" />
      <div className="flex gap-2">
        <button type="button" disabled={removing || removeConfirm.trim().toLowerCase() !== removeTarget.email.toLowerCase()} onClick={removeAccount} className="text-xs px-3 py-2 rounded-lg bg-red-600 text-white disabled:opacity-50">{removing ? 'Removing...' : 'Remove account permanently'}</button>
        <button type="button" disabled={removing} onClick={() => { setRemoveTarget(null); setRemoveConfirm(''); }} className="text-xs px-3 py-2 rounded-lg border">Cancel</button>
      </div>
    </div>}
    <details className="border-t pt-3"><summary className="cursor-pointer font-medium text-sm">Removed accounts (latest 20)</summary>
      {!removed.length ? <p className="text-xs text-stone-600 mt-3">No accounts removed by an operator.</p> : <ul className="space-y-2 mt-3 text-xs text-stone-600">
        {removed.map(item => <li key={item.id} className="break-words">{item.companyName} ({item.email}) - removed {formatTime(item.removedAt)} by {item.removedByEmail || 'a former operator'}</li>)}
      </ul>}
    </details>
    <details className="border-t pt-3"><summary className="cursor-pointer font-medium text-sm">Change record (latest 100)</summary>
      <ul className="space-y-2 mt-3 text-xs text-stone-600">
        {data?.changes?.map((change,index) => <li key={index} className="break-words">{formatTime(change.at)} - {change.action.replace('_',' ')} - {change.userId ? data.accounts.find(a => a.userId === change.userId)?.email || change.userId : 'shared campaign'}<br /><span className="break-all">Actor account {change.actorId}</span></li>)}
      </ul>
    </details>
  </section>;
}
