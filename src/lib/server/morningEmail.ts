/**
 * Morning shortlist email: opt-in, unsubscribe, daily 06:00 (SAST) run.
 *
 * Opt-in lives in the tenant's saved profile (profile.morningEmail), so it
 * follows the profile's own delete and the account erasure with no new table.
 * The email address is copied from the signed-in user when they switch it on;
 * a client can never set it (see stripClientMorningEmail).
 * Unsubscribe links carry a stateless HMAC token derived from PROFILE_FIELD_KEY
 * with its own purpose label, so no new secret is needed.
 */
import crypto from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import type { Foundation } from './foundation';
import type { EmailSender } from './email/sender';
import type { FeedStatus } from './ocdsSync';
import { profileForClient } from './fieldCrypto';
import { buildMorningShortlist } from './morningShortlist';
import { tenderForTenant } from './tenderRequirements';
import { sendDigests, type DigestRecipient } from './shortlistEmail';
import type { TenderArchiveStore } from './tenderArchive';
import { entitlementStatus } from './entitlement';
import { getPlan } from './config';

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url');

function mac(key: string, tenantId: string): string {
  return crypto.createHmac('sha256', key).update(`morning-email-unsubscribe:${tenantId}`).digest('base64url');
}

export function makeUnsubscribeToken(key: string, tenantId: string): string {
  return `${b64(tenantId)}.${mac(key, tenantId)}`;
}

/** Returns the tenant id for a genuine token, otherwise null. */
export function readUnsubscribeToken(key: string, token: unknown): string | null {
  if (!key || typeof token !== 'string' || token.length > 300) return null;
  const [idPart, sig] = token.split('.');
  if (!idPart || !sig) return null;
  let tenantId: string;
  try { tenantId = Buffer.from(idPart, 'base64url').toString('utf8'); } catch { return null; }
  if (!tenantId) return null;
  const want = Buffer.from(mac(key, tenantId));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  return tenantId;
}

/** A client body must never set the opt-in or its address. */
export function stripClientMorningEmail<T extends Record<string, any>>(body: T): T {
  const { morningEmail: _ignored, ...rest } = body || ({} as T);
  return rest as T;
}

const dayKey = (d: Date) => new Date(d.getTime() + 2 * 3600_000).toISOString().slice(0, 10); // SAST day

export interface MorningEmailDeps {
  foundation: Foundation;
  store: Map<string, any>;
  status: FeedStatus;
  sender: EmailSender;
  appUrl: string;
  /** True only when a live provider is configured and sending is switched on. */
  deliveryEnabled: boolean;
  /** Test sends: when set, only these addresses can receive mail. */
  allowlist?: string[];
  /** Tenders a sync already stored: the list to send from when the live feed is stale. */
  archive?: TenderArchiveStore;
}

/**
 * Paying client = an ACTIVE entitlement on a plan that costs money. Free
 * accounts, beta cohort (test_cohort), past_due, cancelled and lapsed accounts
 * are not. Our own database decides, never the client.
 */
export async function isPayingAccount(foundation: Foundation, tenantId: string, now: Date = new Date()): Promise<boolean> {
  const ent = await foundation.repos.entitlements.get(tenantId);
  if (!ent || entitlementStatus(ent, foundation.config, now) !== 'active') return false;
  const plan = getPlan(ent.planId, foundation.config.plans);
  return !!plan && plan.priceCentsZAR > 0;
}

const onAllowlist = (deps: { allowlist?: string[] }, email: string) =>
  !!deps.allowlist?.some(a => a.toLowerCase() === email.toLowerCase());

export const MAX_FEED_AGE_MS = 30 * 60 * 60 * 1000;

/**
 * The tenders this run can rank, and where they came from.
 *
 * The live feed is preferred. When it has not synced for MAX_FEED_AGE_MS (a
 * Treasury outage, a restart mid-outage) the tenders a previous sync stored are
 * used instead, and the email says which date that list is from. Nothing is
 * invented: no stored list means no email, and the operator is told.
 */
export async function tenderSource(
  deps: MorningEmailDeps,
  now: Date,
): Promise<{ tenders: any[]; asOf: string | null; stale: boolean }> {
  const inStore = Array.from(deps.store.values());
  const synced = deps.status.lastSyncedAt ? new Date(deps.status.lastSyncedAt) : null;
  const fresh = !!synced && !Number.isNaN(synced.getTime()) && now.getTime() - synced.getTime() <= MAX_FEED_AGE_MS;
  if (fresh && inStore.length) return { tenders: inStore, asOf: deps.status.lastSyncedAt, stale: false };

  let archived: any[] = [];
  let storedAt: string | null = null;
  if (deps.archive) {
    try {
      archived = await deps.archive.readAll();
      storedAt = await deps.archive.lastStoredAt();
    } catch (err: any) {
      console.error(`[morning-email] could not read the stored tender list: ${String(err?.message || err)}`);
      archived = [];
    }
  }
  const tenders = archived.length ? archived : inStore;
  return { tenders, asOf: deps.status.lastSyncedAt || storedAt, stale: true };
}

/** The operator's own addresses: the accounts in ADMIN_USER_IDS. */
export async function operatorEmails(foundation: Foundation): Promise<string[]> {
  const ids = foundation.config.adminUserIds || [];
  const out: string[] = [];
  for (const id of ids) {
    const user = await foundation.repos.users.getById(id).catch(() => null);
    if (user?.email) out.push(user.email);
  }
  return out;
}

/**
 * Tell the operator the morning email did not go out. Silence is what let this
 * fail for eight days, so every skip and every empty run reaches him.
 */
export async function alertOperator(
  deps: MorningEmailDeps,
  alert: { reason: string; detail: string },
  now: Date = new Date(),
): Promise<boolean> {
  console.error(`[morning-email] not sent (${alert.reason}): ${alert.detail}`);
  const to = await operatorEmails(deps.foundation);
  if (!to.length) {
    console.error('[morning-email] no operator address to alert (ADMIN_USER_IDS has no user with an email); nobody was told.');
    return false;
  }
  if (!deps.deliveryEnabled) {
    console.error(`[morning-email] delivery is off, so the alert to ${to.join(', ')} could not be sent either.`);
    return false;
  }
  const subject = `TenderAgent: the morning email did not go out (${alert.reason})`;
  const text = [
    "TenderAgent's 06:00 morning email did not go out today.",
    '',
    `Reason: ${alert.reason}`,
    alert.detail,
    '',
    `When: ${now.toISOString()}`,
    '',
    'Clients who opted in got nothing. Check the TenderAgent container logs and the Coolify deployment.',
  ].join('\n');
  let told = false;
  for (const email of to) {
    const res = await deps.sender.send({ to: email, subject, text }).catch((err: any) => ({ ok: false, error: String(err?.message || err) }));
    if (res.ok) told = true;
    else console.error(`[morning-email] alert to ${email} failed: ${res.error || 'unknown'}`);
  }
  return told;
}

export async function runMorningDigest(deps: MorningEmailDeps, now: Date = new Date()) {
  const { foundation, status } = deps;
  const repo = foundation.repos.profiles;
  const key = foundation.config.profileFieldKey;
  if (!deps.deliveryEnabled) {
    // No provider, or sending switched off: there is no way to tell anyone by
    // email, so this is logged as loudly as it can be and nothing else happens.
    console.log('[morning-email] not sent: delivery is switched off (MORNING_EMAIL_ENABLED or the provider).');
    return { ran: false as const, reason: 'delivery_off' };
  }
  if (!key) {
    await alertOperator(deps, { reason: 'no_unsubscribe_key', detail: 'PROFILE_FIELD_KEY is not set, so the unsubscribe link cannot be signed and no digest is built.' }, now);
    return { ran: false as const, reason: 'no_unsubscribe_key' };
  }
  if (!repo.listMorningEmailOptIns) {
    await alertOperator(deps, { reason: 'driver_cannot_list', detail: 'This store driver cannot list the accounts that opted in, so nobody could be found.' }, now);
    return { ran: false as const, reason: 'driver_cannot_list' };
  }

  // A stale feed is no longer a reason to send nothing: use the list a sync
  // already stored, and say which date it is from in the email.
  const { tenders, asOf, stale } = await tenderSource(deps, now);
  if (!tenders.length) {
    await alertOperator(deps, {
      reason: 'no_tenders',
      detail: `There is no tender list to send: the live feed has not answered${asOf ? ` since ${asOf}` : ' at all'}, and nothing has been stored yet.`,
    }, now);
    return { ran: false as const, reason: 'no_tenders' };
  }

  const today = dayKey(now);
  const rows = await repo.listMorningEmailOptIns();
  const recipients: (DigestRecipient & { tenantId: string })[] = [];
  let notPaid = 0;
  for (const row of rows) {
    const me = (row.profile as any).morningEmail;
    if (!me?.optedIn || typeof me.email !== 'string' || !me.email || me.lastSentDay === today) continue;
    // Paid clients only. The allowlist is Eric's explicit test list and is the
    // one exemption; once it is removed, free accounts never get this email.
    if (!onAllowlist(deps, me.email) && !(await isPayingAccount(foundation, row.tenantId, now))) { notPaid++; continue; }
    const profile = profileForClient(key, row.profile);
    // Each recipient is ranked with their own reading of a tender, never with
    // a reading another account made.
    const visible = tenders
      .filter((t: any) => !t.tenantId || t.tenantId === row.tenantId)
      .map((t: any) => tenderForTenant(t, row.tenantId));
    recipients.push({
      tenantId: row.tenantId,
      email: me.email,
      optedIn: true,
      items: buildMorningShortlist(visible, profile as any, now),
      unsubscribeUrl: `${deps.appUrl}/api/unsubscribe?t=${makeUnsubscribeToken(key, row.tenantId)}`,
    });
  }
  const run = await sendDigests({ recipients, sender: deps.sender, feedUpdatedAt: asOf, feedStale: stale, appUrl: deps.appUrl, allowlist: deps.allowlist });
  for (const r of recipients.filter(r => run.sent.includes(r.email))) {
    const cur = await repo.get(r.tenantId);
    if (!cur || !(cur.profile as any).morningEmail?.optedIn) continue;
    await repo.put({ tenantId: r.tenantId, profile: { ...cur.profile, morningEmail: { ...(cur.profile as any).morningEmail, lastSentDay: today } }, updatedAt: cur.updatedAt });
  }

  const nothingToSend = run.skipped.filter(s => s.reason === 'nothing_to_send').length;
  const notAllowed = run.skipped.filter(s => s.reason === 'not_allowed').length;
  const sendFailed = run.skipped.filter(s => s.reason === 'send_failed').length;
  console.log(`[morning-email] list from ${asOf || 'unknown'}${stale ? ' (live feed stale)' : ''}: sent ${run.sent.length} of ${recipients.length} due (nothing to send: ${nothingToSend}, not allowed: ${notAllowed}, send failed: ${sendFailed}), not paid: ${notPaid}`);

  if (!run.sent.length) {
    await alertOperator(deps, {
      reason: 'nothing_sent',
      detail: `${recipients.length} opted-in account${recipients.length === 1 ? ' was' : 's were'} due, and none received an email. Nothing to send: ${nothingToSend}, not allowed: ${notAllowed}, send failed: ${sendFailed}, not paid: ${notPaid}. List from ${asOf || 'unknown'}${stale ? ', live feed stale' : ''}.`,
    }, now);
  }

  return { ran: true as const, sent: run.sent.length, skipped: run.skipped.length, notPaid, stale, asOf };
}

/** Next 06:00 SAST (04:00 UTC; South Africa has no daylight saving). */
export function nextRunAt(now: Date): Date {
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 4, 0, 0));
  return t.getTime() > now.getTime() ? t : new Date(t.getTime() + 24 * 3600_000);
}

export function scheduleMorningDigest(run: () => Promise<unknown>): void {
  const arm = () => {
    const wait = nextRunAt(new Date()).getTime() - Date.now();
    setTimeout(() => {
      run().catch(() => console.error('[morning-email] run failed; will try again tomorrow.')).finally(arm);
    }, wait).unref();
  };
  arm();
}

const page = (title: string, body: string) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#14201C"><h1 style="font-size:1.3rem">${title}</h1>${body}</body>`;
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

export function registerMorningEmailRoutes(app: Express, deps: MorningEmailDeps): void {
  const { foundation } = deps;
  const repo = foundation.repos.profiles;
  const key = () => foundation.config.profileFieldKey;

  app.get('/api/morning-email', foundation.requireAuth, async (req: Request, res: Response) => {
    const stored = await repo.get(req.auth!.tenantId);
    const me = (stored?.profile as any)?.morningEmail;
    const email = me?.optedIn ? me.email : null;
    const eligible = (typeof email === 'string' && onAllowlist(deps, email)) || await isPayingAccount(foundation, req.auth!.tenantId);
    res.json({ success: true, optedIn: me?.optedIn === true, email, deliveryAvailable: deps.deliveryEnabled && !!key(), eligible });
  });

  app.post('/api/morning-email', foundation.requireAuth, async (req: Request, res: Response) => {
    const want = req.body?.optedIn;
    if (typeof want !== 'boolean') { res.status(400).json({ success: false, error: 'optedIn must be true or false' }); return; }
    const tenantId = req.auth!.tenantId;
    const stored = await repo.get(tenantId);
    const profile: Record<string, unknown> = { ...(stored?.profile || {}) };
    if (want) {
      const user = await foundation.repos.users.getById(req.auth!.userId);
      if (!user?.email) { res.status(400).json({ success: false, error: 'no_email_on_account' }); return; }
      profile.morningEmail = { optedIn: true, email: user.email, at: new Date().toISOString() };
    } else {
      delete profile.morningEmail;
    }
    await repo.put({ tenantId, profile, updatedAt: new Date() });
    res.json({ success: true, optedIn: want });
  });

  // Unsubscribe: GET only shows a confirm button, so a mail scanner that opens
  // the link cannot unsubscribe anyone. POST does the work. Both need the signed token.
  app.get('/api/unsubscribe', (req: Request, res: Response) => {
    const token = String(req.query.t || '');
    if (!readUnsubscribeToken(key(), token)) { res.status(400).type('html').send(page('Link not valid', '<p>This unsubscribe link is not valid. You can also switch the morning email off in TenderAgent, under Settings.</p>')); return; }
    res.type('html').send(page('Stop the morning email?', `<form method="post" action="/api/unsubscribe"><input type="hidden" name="t" value="${esc(token)}"><button style="padding:.6rem 1rem;font-size:1rem">Yes, unsubscribe me</button></form>`));
  });

  app.post('/api/unsubscribe', express.urlencoded({ extended: false, limit: '2kb' }), async (req: Request, res: Response) => {
    const token = String(req.body?.t || req.query.t || '');
    const tenantId = readUnsubscribeToken(key(), token);
    if (!tenantId) { res.status(400).type('html').send(page('Link not valid', '<p>This unsubscribe link is not valid.</p>')); return; }
    const stored = await repo.get(tenantId);
    if (stored && (stored.profile as any).morningEmail) {
      const profile: Record<string, unknown> = { ...stored.profile };
      delete profile.morningEmail;
      await repo.put({ tenantId, profile, updatedAt: stored.updatedAt });
    }
    res.type('html').send(page('You are unsubscribed', '<p>You will not get the morning email any more. You can turn it back on in TenderAgent, under Settings.</p>'));
  });
}
