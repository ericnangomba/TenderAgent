/**
 * Morning shortlist email ("Nightlist"): HTML body with a plain-text
 * alternative, plus a dispatcher with three hard rules:
 *  - only recipients that opted in are ever considered,
 *  - an optional allowlist (test sends) drops everyone else,
 *  - every email carries an unsubscribe link.
 */
import type { ShortlistItem } from './morningShortlist';
import type { EmailSender, OutboundEmail } from './email/sender';

export const DIGEST_MAX_ITEMS = 8;
const TITLE_MAX = 90;

const ACRONYMS = new Set(['CIDB', 'SARS', 'SANRAL', 'ICT', 'RFQ', 'RFP', 'RFB', 'PSIRA', 'COIDA', 'SA', 'CSD', 'BBBEE', 'B-BBEE', 'SITA', 'WCG', 'CCTV', 'IT', 'HVAC', 'LED', 'PPE', 'VAT', 'WC', 'KZN', 'EC', 'NC', 'GP', 'FS', 'NW', 'LP', 'MP', 'II', 'III', 'IV', 'ERP', 'GIS', 'SCM', 'MFMA', 'ESKOM', 'PTY', 'LTD', 'NPO', 'SMME', 'EPWP', 'DWS', 'DBE', 'SAPS', 'SANDF']);
const SMALL = new Set(['of', 'the', 'and', 'for', 'to', 'in', 'on', 'at', 'a', 'an', 'by', 'or', 'with', 'as', 'from']);

/** ALL CAPS titles become Title Case; mixed-case titles are left alone. Long ones are cut at a word. */
export function tidyTitle(raw: string): string {
  let t = (raw || '').replace(/\s+/g, ' ').trim();
  if (!t) return 'Untitled tender';
  const letters = t.replace(/[^A-Za-z]/g, '');
  const upper = letters.replace(/[^A-Z]/g, '');
  if (letters.length > 3 && upper.length / letters.length > 0.6) {
    t = t.split(' ').map((w, i) => {
      const bare = w.replace(/[^A-Za-z-]/g, '').toUpperCase();
      if (ACRONYMS.has(bare)) return w;
      if (/\d/.test(w)) return w;
      const lower = w.toLowerCase();
      if (i > 0 && SMALL.has(lower)) return lower;
      return lower.replace(/(^|[-(\/])([a-z])/g, (_m, a, b) => a + b.toUpperCase());
    }).join(' ');
  }
  if (t.length > TITLE_MAX) {
    const cut = t.slice(0, TITLE_MAX);
    t = cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).replace(/[\s,;:(-]+$/, '') + '…';
  }
  return t;
}

/** A real reference is short and has a digit. Anything else is a sentence the issuer typed into the field. */
export function realReference(ref: string | undefined): string | null {
  const r = (ref || '').replace(/\s+/g, ' ').trim();
  if (!r || r.length > 32 || !/\d/.test(r)) return null;
  return r;
}

function sast(iso: string | null): string {
  if (!iso) return 'closing date not stated';
  const d = new Date(new Date(iso).getTime() + 2 * 3600_000);
  if (Number.isNaN(d.getTime())) return 'closing date not stated';
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const hh = String(d.getUTCHours()).padStart(2, '0'), mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${days[d.getUTCDay()]} ${d.getUTCDate()} ${mon[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm}`;
}

const left = (n: number) => (n <= 0 ? 'closes today' : n === 1 ? '1 day left' : `${n} days left`);

const VERDICT: Record<ShortlistItem['verdict'], { label: string; color: string }> = {
  ready: { label: 'Looks ready', color: '#0f7a4d' },
  // Not green: something only a person can settle is still open, so the email
  // says what to check instead of implying the tender is ready.
  review: { label: 'Manual review', color: '#a15c00' },
  close: { label: 'Close, a few gaps', color: '#a15c00' },
  gaps: { label: 'Has gaps', color: '#b3261e' },
  unchecked: { label: 'Requirements not read yet', color: '#5f6b66' }
};

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

export interface DigestInput {
  to: string;
  items: ShortlistItem[];
  feedUpdatedAt: Date | string | null;
  /** True when the list came from the stored archive because the live feed is stale. */
  feedStale?: boolean;
  unsubscribeUrl: string;
  appUrl: string;
}

export function buildDigestEmail(input: DigestInput): OutboundEmail | null {
  const items = input.items.filter(i => i.daysToClose >= 0).slice(0, DIGEST_MAX_ITEMS);
  if (!items.length) return null;
  const updated = input.feedUpdatedAt ? new Date(input.feedUpdatedAt) : null;
  const updatedText = updated && !Number.isNaN(updated.getTime())
    ? input.feedStale
      ? `The live tender feed is not answering. This list is the tenders stored from the last good pull on ${sast(updated.toISOString())} (SA time); only tenders still open are listed.`
      : `Tender feed last updated ${sast(updated.toISOString())} (SA time).`
    : 'The date of this tender list is not available.';
  const anyUnchecked = items.some(i => i.verdict === 'unchecked');
  const anyReview = items.some(i => i.verdict === 'review' || (i.review || []).length > 0);
  const note = 'Requirements not read yet: open the tender in TenderAgent and press Analyze to read its document. This list is a first pass from the public feed, so check every requirement against the tender document.';
  const reviewNote = 'Manual review: the app read a condition only you can confirm - a compulsory briefing, a subcontracting requirement, or a CIDB grading it could not read. Confirm it against the tender document before you rely on this list.';
  const firstPass = 'This list is a first pass from the public feed. Check every requirement against the tender document.';
  const head = `${items.length} open tender${items.length === 1 ? '' : 's'} matched against your saved profile`;

  const rows = items.map(i => {
    const ref = realReference(i.referenceNumber);
    const meta = [i.issuingDepartment || 'Issuer not stated', ref ? `Ref ${ref}` : null].filter(Boolean) as string[];
    // What to check: gaps first, then anything only a person can settle.
    // One sentence per note, joined cleanly: drop the full stop before the separator.
    const notes = (i.verdict === 'unchecked' ? [] : [...i.gaps, ...(i.review || [])].slice(0, 3)).map(n => n.replace(/\.\s*$/, ''));
    return { title: tidyTitle(i.title), meta, closes: `Closes ${sast(i.closingDate)} (${left(i.daysToClose)})`, v: VERDICT[i.verdict] || VERDICT.unchecked, notes };
  });

  const text: string[] = [head, updatedText, ''];
  rows.forEach((r, n) => {
    text.push(`${n + 1}. ${r.title}`);
    text.push(`   ${r.meta.join(' | ')}`);
    text.push(`   ${r.closes}`);
    text.push(`   ${r.v.label}${r.notes.length ? ': ' + r.notes.join('; ') : ''}`);
    text.push('');
  });
  if (anyUnchecked) text.push(note, '');
  if (anyReview) text.push(reviewNote, '');
  text.push(firstPass, '');
  text.push(`Open TenderAgent: ${input.appUrl}`, '', `You get this because you turned on the morning email. Stop it any time: ${input.unsubscribeUrl}`);

  const card = rows.map(r => `
<tr><td style="padding:14px 0;border-top:1px solid #e7e5df">
  <div style="font-size:16px;font-weight:600;line-height:1.35;color:#14201c">${esc(r.title)}</div>
  <div style="font-size:13px;color:#5f6b66;margin-top:3px">${esc(r.meta.join('  ·  '))}</div>
  <div style="font-size:13px;color:#14201c;margin-top:3px">${esc(r.closes)}</div>
  <div style="font-size:13px;font-weight:600;color:${r.v.color};margin-top:3px">${esc(r.v.label)}${r.notes.length ? `<span style="font-weight:400;color:#5f6b66">: ${esc(r.notes.join('; '))}</span>` : ''}</div>
</td></tr>`).join('');
  const html = `<!doctype html><html><body style="margin:0;background:#fbfaf7;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border:1px solid #e7e5df;border-radius:10px" cellpadding="0" cellspacing="0"><tr><td style="padding:22px 24px">
  <div style="font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#0f7a4d;font-weight:600">TenderAgent</div>
  <div style="font-size:20px;font-weight:700;color:#14201c;margin-top:4px">Your morning shortlist</div>
  <div style="font-size:14px;color:#5f6b66;margin-top:4px">${esc(head)}.</div>
  <div style="font-size:12px;color:#8a938f;margin-top:2px">${esc(updatedText)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px">${card}</table>
  <div style="margin-top:6px;padding:12px;background:#f5f3ec;border-radius:8px;font-size:13px;line-height:1.5;color:#3b4742">${esc([anyUnchecked ? note : null, anyReview ? reviewNote : null, firstPass].filter(Boolean).join(' '))}</div>
  <div style="margin-top:18px"><a href="${esc(input.appUrl)}" style="display:inline-block;background:#0f7a4d;color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 16px;border-radius:8px">Open TenderAgent</a></div>
  <div style="margin-top:22px;font-size:12px;color:#8a938f;line-height:1.5">You get this because you turned on the morning email. <a href="${esc(input.unsubscribeUrl)}" style="color:#8a938f">Unsubscribe</a></div>
</td></tr></table></td></tr></table></body></html>`;

  return { to: input.to, subject: `Your tender shortlist: ${items.length} to look at`, text: text.join('\n'), html, headers: { 'List-Unsubscribe': `<${input.unsubscribeUrl}>` } };
}

export interface DigestRecipient {
  email: string;
  optedIn: boolean;
  items: ShortlistItem[];
  unsubscribeUrl: string;
}

export interface DigestRun {
  sent: string[];
  skipped: { email: string; reason: 'not_opted_in' | 'not_allowed' | 'nothing_to_send' | 'send_failed' }[];
}

export async function sendDigests(opts: {
  recipients: DigestRecipient[];
  sender: EmailSender;
  feedUpdatedAt: Date | string | null;
  feedStale?: boolean;
  appUrl: string;
  allowlist?: string[];
}): Promise<DigestRun> {
  const allow = opts.allowlist ? new Set(opts.allowlist.map(a => a.trim().toLowerCase())) : null;
  const run: DigestRun = { sent: [], skipped: [] };
  for (const r of opts.recipients) {
    if (!r.optedIn) { run.skipped.push({ email: r.email, reason: 'not_opted_in' }); continue; }
    if (allow && !allow.has(r.email.trim().toLowerCase())) { run.skipped.push({ email: r.email, reason: 'not_allowed' }); continue; }
    const mail = buildDigestEmail({ to: r.email, items: r.items, feedUpdatedAt: opts.feedUpdatedAt, feedStale: opts.feedStale, unsubscribeUrl: r.unsubscribeUrl, appUrl: opts.appUrl });
    if (!mail) { run.skipped.push({ email: r.email, reason: 'nothing_to_send' }); continue; }
    const res = await opts.sender.send(mail);
    if (res.ok) run.sent.push(r.email); else run.skipped.push({ email: r.email, reason: 'send_failed' });
  }
  return run;
}
