/**
 * Morning shortlist email ("Nightlist" v2), building blocks only.
 *
 * Pure builder plus a dispatcher with three hard rules:
 *  - only recipients that opted in are ever considered,
 *  - an optional allowlist (used for test sends) drops everyone else,
 *  - every email carries an unsubscribe link.
 * Sending goes through the EmailSender interface. Today that is the log
 * sender, so nothing leaves the server until a provider is approved.
 * Not wired to a route or timer yet: see the branch notes.
 */
import type { ShortlistItem } from './morningShortlist';
import type { EmailSender, OutboundEmail } from './email/sender';

export const DIGEST_MAX_ITEMS = 8;

const VERDICT_LABEL: Record<ShortlistItem['verdict'], string> = {
  ready: 'Looks ready',
  close: 'Close, a few gaps',
  unchecked: 'Not checked yet (requirements not in the feed)',
  gaps: 'Has gaps'
};

export interface DigestInput {
  to: string;
  items: ShortlistItem[];
  /** When the tender feed was last refreshed, shown in the email. */
  feedUpdatedAt: Date | string | null;
  unsubscribeUrl: string;
  appUrl: string;
}

export function buildDigestEmail(input: DigestInput): OutboundEmail | null {
  const items = input.items.filter(i => i.daysToClose >= 0).slice(0, DIGEST_MAX_ITEMS);
  if (!items.length) return null; // nothing to say: send nothing
  const updated = input.feedUpdatedAt ? new Date(input.feedUpdatedAt) : null;
  const updatedText = updated && !Number.isNaN(updated.getTime())
    ? `Tender feed last updated: ${updated.toISOString().slice(0, 16).replace('T', ' ')} UTC.`
    : 'Tender feed last-updated time is not available.';
  const lines: string[] = [
    `Your morning shortlist: ${items.length} open tender${items.length === 1 ? '' : 's'} matched against your saved profile.`,
    updatedText,
    ''
  ];
  items.forEach((i, n) => {
    lines.push(`${n + 1}. ${i.title}`);
    lines.push(`   ${i.issuingDepartment || 'Issuer not stated'} | Ref ${i.referenceNumber || 'n/a'} | closes in ${i.daysToClose} day${i.daysToClose === 1 ? '' : 's'}`);
    lines.push(`   ${VERDICT_LABEL[i.verdict]}${i.gaps.length ? ': ' + i.gaps.slice(0, 2).join('; ') : ''}`);
    lines.push('');
  });
  lines.push('This is a first pass from the public feed. Open the tender document and check every requirement against it.');
  lines.push(`Open TenderAgent: ${input.appUrl}`);
  lines.push('');
  lines.push(`You get this because you turned on the morning email. Stop it any time: ${input.unsubscribeUrl}`);
  return { to: input.to, subject: `Your tender shortlist: ${items.length} to look at`, text: lines.join('\n'), headers: { 'List-Unsubscribe': `<${input.unsubscribeUrl}>` } };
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
  appUrl: string;
  /** When set, only these addresses can receive mail (test sends). */
  allowlist?: string[];
}): Promise<DigestRun> {
  const allow = opts.allowlist ? new Set(opts.allowlist.map(a => a.trim().toLowerCase())) : null;
  const run: DigestRun = { sent: [], skipped: [] };
  for (const r of opts.recipients) {
    if (!r.optedIn) { run.skipped.push({ email: r.email, reason: 'not_opted_in' }); continue; }
    if (allow && !allow.has(r.email.trim().toLowerCase())) { run.skipped.push({ email: r.email, reason: 'not_allowed' }); continue; }
    const mail = buildDigestEmail({ to: r.email, items: r.items, feedUpdatedAt: opts.feedUpdatedAt, unsubscribeUrl: r.unsubscribeUrl, appUrl: opts.appUrl });
    if (!mail) { run.skipped.push({ email: r.email, reason: 'nothing_to_send' }); continue; }
    const res = await opts.sender.send(mail);
    if (res.ok) run.sent.push(r.email); else run.skipped.push({ email: r.email, reason: 'send_failed' });
  }
  return run;
}
