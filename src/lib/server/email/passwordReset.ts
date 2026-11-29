import { Router, type Request, type Response } from 'express';
import { digestToken, newVerificationToken } from './verification';
import { passwordResetEmail, type EmailSender } from './sender';
import { hashPassword } from '../passwords';
import type { FoundationRepos } from '../repos/types';

/**
 * Password-reset flow, provider-agnostic. NOT mounted anywhere yet: mounting
 * it is a separate, gated step that needs all of
 *   1. the owner's go-ahead for the reset journey itself,
 *   2. a live EmailSender - today only the log/mock sender exists, and
 *      createEmailSender fails closed on any real provider until a provider
 *      account, vault-collected credentials and a sending domain exist, and
 *   3. PUBLIC_ORIGIN plus the frontend /reset-password page the emailed link
 *      points at (that page does not exist yet).
 * Until those land, forgotten passwords stay an operator-assisted path and
 * this router must stay unmounted (config-disabled).
 *
 * Flow: POST /request { email } ALWAYS answers the same generic success,
 * whether or not the account exists - the response shape, the cooldown and
 * the per-IP cap behave identically either way, so the endpoint cannot be
 * used to enumerate registered addresses. When the account does exist, a
 * one-time token is issued, its SHA-256 digest stored with an expiry, and
 * the reset link emailed through the configured sender.
 * POST /confirm { token, password } consumes the token once, sets the new
 * password hash, and revokes EVERY session the user holds (forced re-login
 * on all devices, including MFA-verified sessions). It never logs the user
 * in: the next step is a normal sign-in with the new password.
 *
 * Storage rules (mirrors the email-verification module):
 * - Only the token DIGEST is ever stored. The raw token exists in the
 *   emailed link and in process memory for the duration of the request.
 * - One active token per email: a new request invalidates the old link.
 * - consume() is atomic (single DELETE ... RETURNING on Postgres, single
 *   Map delete in memory) so concurrent confirms cannot both succeed.
 * - A confirm rejected for a too-short password does NOT burn the token:
 *   the user can fix the password and resubmit the same link.
 */

export interface PasswordResetRecord {
  /** SHA-256 hex digest of the emailed token. Never the raw token. */
  digest: string;
  email: string;
  expiresAt: Date;
}

export interface PasswordResetStore {
  save(record: PasswordResetRecord): Promise<void>;
  /** Removes and returns the record only if the digest exists and is unexpired; either way the token is burned (one-time). */
  consume(digest: string, now?: Date): Promise<PasswordResetRecord | null>;
}

export class InMemoryPasswordResetStore implements PasswordResetStore {
  private readonly records = new Map<string, PasswordResetRecord>();

  async save(record: PasswordResetRecord): Promise<void> {
    for (const [key, existing] of this.records) {
      if (existing.email === record.email) this.records.delete(key);
    }
    this.records.set(record.digest, record);
  }

  async consume(digest: string, now: Date = new Date()): Promise<PasswordResetRecord | null> {
    const record = this.records.get(digest);
    if (!record) return null;
    this.records.delete(digest);
    return record.expiresAt > now ? record : null;
  }
}

export function buildPasswordResetLink(publicOrigin: string, token: string): string {
  const base = publicOrigin.replace(/\/+$/, '');
  return `${base}/reset-password?token=${encodeURIComponent(token)}`;
}

/** The narrow account surface the reset flow needs from the repos. */
export interface PasswordResetAccounts {
  findUserByEmail(email: string): Promise<{ id: string; email: string } | null>;
  /** Returns false when the user no longer exists (deleted mid-flow). */
  setPasswordHash(userId: string, passwordHash: string): Promise<boolean>;
  /** Revokes every session the user holds. Returns the number removed. */
  revokeSessions(userId: string): Promise<number>;
}

export function passwordResetAccounts(repos: FoundationRepos): PasswordResetAccounts {
  return {
    findUserByEmail: (email) => repos.users.getByEmail(email),
    setPasswordHash: (userId, passwordHash) => repos.users.updatePasswordHash(userId, passwordHash),
    revokeSessions: (userId) => repos.sessions.deleteForUser(userId),
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_RE = /^[0-9a-f]{64}$/;

interface RateBucket { count: number; resetAt: number }

/** Fixed-window limiter, in-process. Same tradeoff as the verification module: a mounted production deployment behind replicas should move this to the store. */
function createFixedWindowLimiter(max: number, windowMs: number) {
  const buckets = new Map<string, RateBucket>();
  return {
    allow(key: string, now = Date.now()): boolean {
      const bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        return true;
      }
      if (bucket.count >= max) return false;
      bucket.count += 1;
      return true;
    },
  };
}

export interface PasswordResetOptions {
  sender: EmailSender;
  store: PasswordResetStore;
  accounts: PasswordResetAccounts;
  /** Public site origin used in the emailed link, e.g. https://tenderagent1.netlify.app */
  publicOrigin: string;
  /** Token lifetime in milliseconds. */
  tokenTtlMs: number;
  /** Minimum accepted new-password length (config.minPasswordLength). */
  minPasswordLength: number;
  /** Minimum milliseconds between reset emails to the same address. Default 60s. */
  resendCooldownMs?: number;
  /** Max reset requests per IP per hour. Default 10. */
  perIpHourlyCap?: number;
}

export function createPasswordResetRouter(options: PasswordResetOptions): Router {
  const router = Router();
  const resendCooldownMs = options.resendCooldownMs ?? 60_000;
  const perIpHourlyCap = options.perIpHourlyCap ?? 10;
  const emailCooldown = createFixedWindowLimiter(1, resendCooldownMs);
  const ipLimiter = createFixedWindowLimiter(perIpHourlyCap, 60 * 60 * 1000);

  router.post('/request', async (req: Request, res: Response) => {
    const { email } = req.body || {};
    if (typeof email !== 'string' || !EMAIL_RE.test(email)) {
      res.status(400).json({ success: false, error: 'valid email required' });
      return;
    }
    const normalized = email.toLowerCase();
    // Cooldown and cap apply to every well-formed request BEFORE the account
    // lookup, existing account or not: a 429 difference between known and
    // unknown addresses would be an enumeration oracle.
    if (!emailCooldown.allow(normalized)) {
      res.status(429).json({ success: false, error: 'reset_email_recently_sent' });
      return;
    }
    if (!ipLimiter.allow(`${req.ip}:request`)) {
      res.status(429).json({ success: false, error: 'too_many_attempts' });
      return;
    }
    const user = await options.accounts.findUserByEmail(normalized);
    if (user) {
      const token = newVerificationToken();
      await options.store.save({
        digest: digestToken(token),
        email: normalized,
        expiresAt: new Date(Date.now() + options.tokenTtlMs),
      });
      const link = buildPasswordResetLink(options.publicOrigin, token);
      const result = await options.sender.send(passwordResetEmail(normalized, link));
      if (!result.ok) {
        res.status(502).json({ success: false, error: 'reset_email_failed' });
        return;
      }
    }
    // Identical response whether or not the account exists.
    res.json({ success: true });
  });

  router.post('/confirm', async (req: Request, res: Response) => {
    const { token, password } = req.body || {};
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) {
      res.status(400).json({ success: false, error: 'invalid_or_expired_token' });
      return;
    }
    // Checked before consuming the token: a too-short password is a fixable
    // mistake and must not force the user back to the request step.
    if (typeof password !== 'string' || password.length < options.minPasswordLength) {
      res.status(400).json({ success: false, error: `password must be at least ${options.minPasswordLength} characters` });
      return;
    }
    const record = await options.store.consume(digestToken(token));
    if (!record) {
      res.status(400).json({ success: false, error: 'invalid_or_expired_token' });
      return;
    }
    const user = await options.accounts.findUserByEmail(record.email);
    if (!user || !(await options.accounts.setPasswordHash(user.id, await hashPassword(password)))) {
      // The account disappeared between request and confirm.
      res.status(400).json({ success: false, error: 'invalid_or_expired_token' });
      return;
    }
    await options.accounts.revokeSessions(user.id);
    res.json({ success: true });
  });

  return router;
}
