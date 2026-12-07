import React, { useEffect, useState } from 'react';

interface Row {
  tenantId: string; email: string | null; companyName: string | null; plan: string; amountZAR: number; interval: string;
  status: string; startedAt: string | null; nextRenewal: string | null; cancelAtPeriodEnd: boolean; refundedAt: string | null;
  provider: string | null; subscriptionRef: string | null; lastChangedAt: string;
  audit: Array<{ at: string; type: string; provider: string; eventId: string }>;
}
const d = (v: string | null) => (v ? new Date(v).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' }) : '-');

/** Operator-only list of paying clients, from our own records of Paystack events. No card data is held or shown. */
export const PaidClients: React.FC = () => {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    fetch('/api/admin/paid-clients').then(async r => { const b = await r.json().catch(() => ({})); if (!r.ok) throw new Error(b.error || String(r.status)); setRows(b.clients); })
      .catch(e => setErr(String(e.message || e)));
  }, []);
  return (
    <div className="bg-white border border-stone-200 rounded-xl p-5" data-testid="paid-clients">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">Paid clients</h3>
      <p className="text-[11px] text-stone-500 mt-0.5">From our own records of Paystack payment events. Amount is the plan price. No card details are stored.</p>
      {err && <p className="text-sm text-red-700 mt-2">Could not load paid clients ({err}).</p>}
      {rows && rows.length === 0 && <p className="text-sm text-stone-500 mt-2">No paying clients yet.</p>}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto mt-2">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-[10px] uppercase text-stone-500"><th className="pr-3 py-1">Client</th><th className="pr-3">Plan</th><th className="pr-3">Status</th><th className="pr-3">Started</th><th className="pr-3">Next renewal</th><th>Last change</th></tr></thead>
            <tbody>
              {rows.map(r => (
                <React.Fragment key={r.tenantId}>
                  <tr className="border-t border-stone-200 align-top">
                    <td className="pr-3 py-1.5"><div className="font-medium">{r.companyName || '-'}</div><div className="text-stone-500">{r.email || '-'}</div></td>
                    <td className="pr-3">{r.plan}<div className="text-stone-500">R{r.amountZAR.toFixed(2)} / {r.interval === 'monthly' ? 'month' : r.interval}</div></td>
                    <td className="pr-3"><span className="font-semibold">{r.status}</span>{r.cancelAtPeriodEnd && <div className="text-amber-700">cancels at period end</div>}{r.refundedAt && <div className="text-red-700">refunded {d(r.refundedAt)}</div>}</td>
                    <td className="pr-3">{d(r.startedAt)}</td>
                    <td className="pr-3">{d(r.nextRenewal)}</td>
                    <td>{d(r.lastChangedAt)}</td>
                  </tr>
                  <tr><td colSpan={6} className="pb-2">
                    <details><summary className="cursor-pointer text-emerald-700">Audit trail ({r.audit.length})</summary>
                      <ul className="mt-1 space-y-0.5 text-stone-600">
                        {r.audit.length === 0 && <li>No payment events recorded.</li>}
                        {r.audit.map(a => <li key={a.eventId}>{d(a.at)} &middot; {a.type} &middot; {a.provider} &middot; <span className="text-stone-400">{a.eventId}</span></li>)}
                        {r.subscriptionRef && <li className="text-stone-400">Subscription ref: {r.subscriptionRef}</li>}
                      </ul>
                    </details>
                  </td></tr>
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
