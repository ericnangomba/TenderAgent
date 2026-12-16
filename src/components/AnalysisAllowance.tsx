import React, { useState } from 'react';

/**
 * Operator control: give one named account more analyses for the period it is
 * consuming from now.
 *
 * The server is the only authority here. This panel never assumes a grant
 * landed: it shows what the server returned after the write, and if the
 * backend is older than this page it says so instead of pretending.
 * Usage history is preserved by design - a grant adds allowance, it does not
 * reset the consumed count.
 */
interface Allowance {
  email: string;
  periodKey: string;
  used: number;
  included: number;
  bonus: number;
  remaining: number;
  planId: string | null;
  status: string;
}

const MESSAGES: Record<string, string> = {
  valid_email_required: 'Enter the account email address.',
  whole_number_of_analyses_required: 'Enter a whole number of analyses, 1 or more.',
  amount_out_of_range: 'That is more than one grant may add.',
  confirmation_must_name_the_account: 'The confirmation must name the account exactly.',
  account_not_found: 'No account has that email address.',
  period_bonus_cap_reached: 'That account has reached the most extra analyses one month can hold.',
  too_many_attempts: 'Too many attempts. Wait a minute and try again.',
};

async function readJson(res: Response): Promise<any | null> {
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

export const AnalysisAllowance: React.FC = () => {
  const [email, setEmail] = useState('');
  const [amount, setAmount] = useState('3');
  const [allowance, setAllowance] = useState<Allowance | null>(null);
  const [maxGrant, setMaxGrant] = useState(20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const unsupported = 'This backend build does not support analysis grants yet. Redeploy the backend, then reload this page.';

  const lookup = async () => {
    setBusy(true); setError(null); setNotice(null); setPending(false); setAllowance(null);
    try {
      const res = await fetch(`/api/admin/analyses?email=${encodeURIComponent(email.trim())}`);
      const body = await readJson(res);
      if (!body) { setError(unsupported); return; }
      if (!res.ok || !body.allowance) { setError(MESSAGES[body.error] || `Could not read that account (${body.error || res.status}).`); return; }
      setAllowance(body.allowance as Allowance);
      if (typeof body.maxGrant === 'number') setMaxGrant(body.maxGrant);
    } catch {
      setError('Could not reach the server. Try again.');
    } finally { setBusy(false); }
  };

  const grant = async () => {
    if (!allowance) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await fetch('/api/admin/analyses/grant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: allowance.email, amount: Number(amount), confirmation: allowance.email }),
      });
      const body = await readJson(res);
      if (!body) { setError(unsupported); return; }
      if (!res.ok || body.success !== true || !body.allowance) {
        setError(MESSAGES[body.error] || `The grant was not confirmed (${body.error || res.status}). Nothing was added.`);
        return;
      }
      // Show only what the server returned after the write.
      setAllowance(body.allowance as Allowance);
      setNotice(`${body.amount} analyses granted to ${body.allowance.email}. They now have ${body.allowance.remaining} of ${body.allowance.included + body.allowance.bonus} left this month.`);
      setPending(false);
    } catch {
      setError('Could not reach the server. Nothing was added.');
    } finally { setBusy(false); }
  };

  const n = Number(amount);
  const validAmount = Number.isInteger(n) && n >= 1 && n <= maxGrant;
  const effect = allowance && validAmount
    ? `Grant ${n} ${n === 1 ? 'analysis' : 'analyses'} to ${allowance.email}: they have ${allowance.remaining} of ${allowance.included + allowance.bonus} left this month, and will have ${allowance.remaining + n}. Their used count (${allowance.used}) does not change.`
    : null;

  const input = 'border border-stone-300 rounded-lg px-3 py-2 text-sm w-full';

  return (
    <div className="bg-white border border-stone-200 rounded-xl p-5" data-testid="analysis-allowance">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">Analysis allowance</h3>
      <p className="text-[11px] text-stone-500 mt-0.5">
        Give one account more analyses for this month. The used count is kept as it is, so usage history and billing do not change.
      </p>

      <div className="mt-3 flex flex-col sm:flex-row gap-2 sm:items-end">
        <label className="flex-1 text-xs text-stone-600">
          Account email
          <input
            className={`${input} mt-1`}
            type="email"
            value={email}
            placeholder="tester@example.co.za"
            onChange={(e) => { setEmail(e.target.value); setAllowance(null); setPending(false); setNotice(null); }}
          />
        </label>
        <button
          type="button"
          onClick={lookup}
          disabled={busy || !email.includes('@')}
          className="rounded-lg bg-stone-800 text-white text-xs font-semibold px-4 py-2 disabled:opacity-50 shrink-0"
        >
          Look up
        </button>
      </div>

      {error && <p className="text-sm text-red-700 mt-2" role="alert">{error}</p>}

      {allowance && (
        <div className="mt-3 rounded-lg border border-stone-200 bg-stone-50 p-3">
          <p className="text-sm text-[#14201C]">
            <strong>{allowance.email}</strong> has used <strong>{allowance.used}</strong> of{' '}
            <strong>{allowance.included + allowance.bonus}</strong> analyses this month
            {allowance.bonus > 0 ? ` (${allowance.included} included + ${allowance.bonus} granted)` : ''}, so{' '}
            <strong>{allowance.remaining}</strong> left.
          </p>
          <p className="text-[11px] text-stone-500 mt-1">
            Plan {allowance.planId || 'none'} · status {allowance.status} · period {allowance.periodKey}
          </p>

          {pending && effect && (
            <p className="mt-3 text-xs text-stone-700">{effect}</p>
          )}
          <div className="mt-3 flex flex-col sm:flex-row gap-2 sm:items-end">
            <label className="w-32 text-xs text-stone-600">
              Analyses to add
              <input
                className={`${input} mt-1`}
                type="number"
                min={1}
                max={maxGrant}
                value={amount}
                onChange={(e) => { setAmount(e.target.value); setPending(false); setNotice(null); }}
              />
            </label>
            {!pending ? (
              <button
                type="button"
                onClick={() => setPending(true)}
                disabled={busy || !validAmount}
                className="rounded-lg bg-emerald-700 text-white text-xs font-semibold px-4 py-2 disabled:opacity-50 shrink-0"
              >
                Grant {validAmount ? n : ''} {n === 1 ? 'analysis' : 'analyses'}
              </button>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={grant}
                  disabled={busy}
                  className="rounded-lg bg-emerald-700 text-white text-xs font-semibold px-4 py-2 disabled:opacity-50"
                >
                  {busy ? 'Granting…' : 'Confirm grant'}
                </button>
                <button
                  type="button"
                  onClick={() => setPending(false)}
                  disabled={busy}
                  className="rounded-lg border border-stone-300 text-xs font-semibold px-4 py-2"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
          {notice && <p className="text-sm text-emerald-800 mt-2" role="status">{notice}</p>}
        </div>
      )}
    </div>
  );
};
