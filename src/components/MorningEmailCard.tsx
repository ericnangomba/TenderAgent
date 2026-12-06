import React, { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';

/** Opt-in switch for the 06:00 morning shortlist email. Shown on the Account page. */
export const MorningEmailCard: React.FC<{ isDarkMode: boolean }> = ({ isDarkMode }) => {
  const card = `border rounded-xl p-6 space-y-3 mt-6 ${isDarkMode ? 'bg-slate-900 border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-700 shadow-sm'}`;
  const [mail, setMail] = useState<{ optedIn: boolean; email: string | null; deliveryAvailable: boolean; eligible?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = () => fetch('/api/morning-email').then(r => (r.ok ? r.json() : null)).then(d => { if (d?.success) setMail(d); }).catch(() => undefined);
  useEffect(() => { void load(); }, []);
  const toggle = async (optedIn: boolean) => {
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/morning-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ optedIn }) });
      const d = await res.json();
      if (!res.ok || !d.success) throw new Error(d.error || 'Could not save');
      await load();
    } catch (e: any) { setError(e?.message || 'Could not save'); } finally { setBusy(false); }
  };
  if (!mail) return null;
  return (
    <section className={card} data-testid="morning-email-card">
      <h3 className="text-sm font-semibold flex items-center gap-2"><Mail className="w-4 h-4" />Morning email</h3>
      <p className="text-sm leading-relaxed">A short list of open tenders that match your saved profile, sent about 06:00 South African time. It is a first pass from the public feed, so check each tender document yourself. Every email has an unsubscribe link.</p>
      {!mail.deliveryAvailable && <p className="text-sm text-amber-700">Email sending is not switched on yet, so nothing is sent for now. Your choice is saved.</p>}
      {mail.eligible === false && <p className="text-sm text-amber-700">The morning email is for paying plans. You can switch it on now, and it starts once your plan is active.</p>}
      <p className="text-sm">{mail.optedIn ? `On. Sent to ${mail.email}.` : 'Off.'}</p>
      <button onClick={() => toggle(!mail.optedIn)} disabled={busy} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50">
        {busy ? 'Saving…' : mail.optedIn ? 'Turn off' : 'Turn on the morning email'}
      </button>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </section>
  );
};
