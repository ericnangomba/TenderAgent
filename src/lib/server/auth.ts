/**
 * Account and session service: email+password signup, login, logout,
 * and the session middleware that attaches req.auth.
 */
import { randomBytes, createHash } from 'node:crypto';
import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import type { FoundationRepos, Session, Tenant, User } from './repos/types';
import { hashPassword, verifyPassword } from './passwords';
import type { FoundationConfig } from './config';
import type { EmailSender } from './email/sender';
import { EMAIL_CODE_TTL_MINUTES, emailCodeMessage, issueEmailCode, maskEmail, verifyEmailCode } from './mfaEmail';

export const SESSION_COOKIE = 'ta_session';

export interface AuthContext {
  userId: string;
  tenantId: string;
  email: string;
  /** True when this session presented the required second factor. */
  mfaVerified?: boolean;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function setSessionCookie(res: Response, token: string, maxAgeMs: number, secure: boolean): void {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
  ];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res: Response): void {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export async function createSession(
  repos: FoundationRepos,
  config: FoundationConfig,
  user: User,
  opts: { pendingMfa?: boolean; ttlMs?: number; mfaVerified?: boolean } = {},
): Promise<{ token: string; session: Session }> {
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  const ttl = opts.ttlMs ?? config.sessionTtlHours * 60 * 60 * 1000;
  const session: Session = {
    id: randomBytes(16).toString('hex'),
    userId: user.id,
    tenantId: user.tenantId,
    tokenHash: hashToken(token),
    expiresAt: new Date(now.getTime() + ttl),
    createdAt: now,
    mfaVerified: opts.mfaVerified === true,
    pendingMfa: opts.pendingMfa === true,
  };
  await repos.sessions.create(session);
  return { token, session };
}

export async function resolveSession(
  repos: FoundationRepos,
  token: string | undefined,
): Promise<AuthContext | null> {
  if (!token) return null;
  const session = await repos.sessions.getByTokenHash(hashToken(token));
  if (!session) return null;
  // A session still waiting for its second factor authenticates nothing:
  // only /auth/mfa/verify may use it, and it reads the record directly.
  // Checked before expiry so the verify route can answer mfa_pending_expired
  // instead of the middleware silently deleting the record first.
  if (session.pendingMfa) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await repos.sessions.delete(session.id);
    return null;
  }
  const user = await repos.users.getById(session.userId);
  if (!user) return null;
  return { userId: user.id, tenantId: user.tenantId, email: user.email, mfaVerified: session.mfaVerified === true };
}

export function createSessionMiddleware(repos: FoundationRepos) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const auth = await resolveSession(repos, token);
      if (auth) req.auth = auth;
    } catch (err) {
      console.error('[foundation] session resolution failed:', err);
    }
    next();
  };
}

/** Fixed-window brute-force throttle, keyed per caller-chosen bucket, in-process. */
function createRateLimiter(maxAttempts: number, windowMs: number) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const bucketFor = (key: string) => {
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    // Lazy cleanup so the map cannot grow unboundedly.
    if (buckets.size > 10000) {
      for (const [k, b] of buckets) if (now >= b.resetAt) buckets.delete(k);
    }
    return bucket;
  };
  return {
    /** Increment and decide - the IP-wide entry check. */
    allow(key: string): boolean {
      const bucket = bucketFor(key);
      bucket.count += 1;
      return bucket.count <= maxAttempts;
    },
    /** Would one more attempt fit this window? Does NOT increment. */
    peek(key: string): boolean {
      return bucketFor(key).count < maxAttempts;
    },
    /** Record one FAILED attempt against a bucket (successes don't count). */
    hit(key: string): void {
      bucketFor(key).count += 1;
    },
    /** Clear a bucket, e.g. after a fresh second-factor code was delivered. */
    reset(key: string): void {
      buckets.delete(key);
    },
  };
}

function isSecureRequest(req: Request, config: FoundationConfig): boolean {
  return config.cookieSecure || req.secure || req.headers['x-forwarded-proto'] === 'https';
}

export interface AuthRouterOptions {
  /** Outbound email. The email second-factor option is offered only when this
   *  sender actually delivers; the log sender would strand the person it is
   *  meant to rescue, so it does not count. */
  emailSender?: EmailSender;
}

export function createAuthRouter(repos: FoundationRepos, config: FoundationConfig, options: AuthRouterOptions = {}): Router {
  const router = Router();
  const emailSender = options.emailSender;
  const emailCodeAvailable = () => Boolean(repos.mfaEmail && emailSender?.deliverable);
  const ipLimiter = createRateLimiter(config.authRateLimit.maxAttempts, config.authRateLimit.windowMs);
  // Per-account credential-stuffing throttle: an attacker rotating IPs (the
  // IP limiter's only key) still hits this one. Counts FAILURES only, so the
  // owner's own successful logins never consume the bucket and the window
  // always clears on its own (bounded by AUTH_RATE_LIMIT_WINDOW_MS). Known
  // tradeoff: sustained failed attempts against one account DO throttle that
  // account's logins - including the owner's - for the window duration.
  const accountLimiter = createRateLimiter(config.authRateLimit.maxAttempts, config.authRateLimit.windowMs);

  router.use((req: Request, res: Response, next) => {
    if (!req.path.startsWith('/auth/')) { next(); return; }
    if (!ipLimiter.allow(`${req.ip}:${req.path}`)) {
      res.status(429).json({ success: false, error: 'too_many_attempts' });
      return;
    }
    next();
  });

  router.post('/auth/signup', async (req: Request, res: Response) => {
    try {
      const { email, password, companyName } = req.body || {};
      // Enquiry reference from a tracked link (?ref=QD-1234). Anything that is
      // not that exact shape is ignored rather than stored: this value is only
      // reported to the operator and must never influence access.
      const rawRef = typeof (req.body || {}).ref === 'string' ? (req.body.ref as string).trim() : '';
      const signupRef = /^QD-\d{1,9}$/.test(rawRef) ? rawRef : null;
      if (typeof email !== 'string' || !EMAIL_RE.test(email)) {
        res.status(400).json({ success: false, error: 'valid email required' });
        return;
      }
      if (typeof password !== 'string' || password.length < config.minPasswordLength) {
        res.status(400).json({ success: false, error: `password must be at least ${config.minPasswordLength} characters` });
        return;
      }
      if (await repos.users.getByEmail(email)) {
        res.status(409).json({ success: false, error: 'email_already_registered' });
        return;
      }
      const now = new Date();
      const tenant: Tenant = {
        id: randomBytes(16).toString('hex'),
        companyName: typeof companyName === 'string' && companyName.trim() ? companyName.trim() : email,
        createdAt: now,
      };
      const user: User = {
        id: randomBytes(16).toString('hex'),
        tenantId: tenant.id,
        email: email.toLowerCase(),
        passwordHash: await hashPassword(password),
        createdAt: now,
        signupRef,
      };
      await repos.tenants.create(tenant);
      await repos.users.create(user);
      const { token } = await createSession(repos, config, user);
      setSessionCookie(res, token, config.sessionTtlHours * 60 * 60 * 1000, isSecureRequest(req, config));
      res.json({ success: true, tenantId: tenant.id, email: user.email, userId: user.id, isAdmin: config.adminUserIds.includes(user.id) });
    } catch (err: any) {
      res.status(err.message === 'email_already_registered' ? 409 : 500).json({ success: false, error: err.message });
    }
  });

  router.post('/auth/login', async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body || {};
      if (typeof email !== 'string' || typeof password !== 'string') {
        res.status(400).json({ success: false, error: 'email and password required' });
        return;
      }
      const accountKey = `login-account:${email.toLowerCase()}`;
      if (!accountLimiter.peek(accountKey)) {
        res.status(429).json({ success: false, error: 'too_many_attempts' });
        return;
      }
      const user = await repos.users.getByEmail(email);
      if (!user || !(await verifyPassword(password, user.passwordHash))) {
        accountLimiter.hit(accountKey);
        // Same response either way - do not reveal which emails exist.
        res.status(401).json({ success: false, error: 'invalid_credentials' });
        return;
      }
      const isAdmin = config.adminUserIds.includes(user.id);
      const mfa = isAdmin ? await repos.mfa.get(user.id) : null;
      // ADMIN_MFA_ENFORCED=false is the operator recovery path its config
      // comment promises: an enrolled admin signs in with the password alone,
      // and the admin routes stop demanding a verified second factor. Enforced
      // (the default) keeps the pending-session step below.
      if (isAdmin && mfa?.enabled && config.adminMfaEnforced) {
        // Enrolled admin: password alone gets a pending session that unlocks
        // nothing until the second factor verifies (10-minute window).
        const pending = await createSession(repos, config, user, { pendingMfa: true, ttlMs: 10 * 60 * 1000 });
        setSessionCookie(res, pending.token, 10 * 60 * 1000, isSecureRequest(req, config));
        res.json({
          success: true,
          mfaRequired: true,
          // Which mailbox a fallback code would go to, and whether that option
          // can be delivered here. Never the full address.
          emailHint: maskEmail(user.email),
          emailCodeAvailable: emailCodeAvailable(),
        });
        return;
      }
      const { token } = await createSession(repos, config, user);
      setSessionCookie(res, token, config.sessionTtlHours * 60 * 60 * 1000, isSecureRequest(req, config));
      res.json({ success: true, tenantId: user.tenantId, email: user.email, userId: user.id, isAdmin, mfaSetupRequired: isAdmin && config.adminMfaEnforced && !mfa?.enabled });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.post('/auth/logout', async (req: Request, res: Response) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      if (token) {
        const session = await repos.sessions.getByTokenHash(hashToken(token));
        if (session) await repos.sessions.delete(session.id);
      }
      clearSessionCookie(res);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Second-factor verification for pending sessions. Reads the pending
  // session record directly - the session middleware deliberately does not
  // authenticate pending sessions.
  const mfaLimiter = createRateLimiter(5, 5 * 60 * 1000);
  router.post('/auth/mfa/verify', async (req: Request, res: Response) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const session = token ? await repos.sessions.getByTokenHash(hashToken(token)) : null;
      if (!session || !session.pendingMfa) {
        res.status(401).json({ success: false, error: 'mfa_not_pending' });
        return;
      }
      if (session.expiresAt.getTime() <= Date.now()) {
        await repos.sessions.delete(session.id);
        res.status(401).json({ success: false, error: 'mfa_pending_expired' });
        return;
      }
      const key = `mfa:${session.userId}`;
      if (!mfaLimiter.peek(key)) {
        res.status(429).json({ success: false, error: 'too_many_attempts' });
        return;
      }
      const { code } = req.body || {};
      if (typeof code !== 'string' || !code.trim()) {
        res.status(400).json({ success: false, error: 'code required' });
        return;
      }
      const { verifySecondFactor } = await import('./mfa');
      const result = await verifySecondFactor(repos, config.profileFieldKey, session.userId, code);
      // Third option: the 6-digit code emailed to the registered address.
      // Tried only after the authenticator and the recovery codes, so a TOTP
      // code is never reinterpreted as an email code. Single use: the attempt
      // that accepts it destroys it.
      const emailed = result.ok ? { ok: false } : await verifyEmailCode(repos, session.userId, code.trim());
      const via: 'totp' | 'recovery' | 'email' | null = result.ok ? (result.via ?? null) : emailed.ok ? 'email' : null;
      if (!via) {
        mfaLimiter.hit(key);
        res.status(401).json({ success: false, error: 'invalid_code' });
        return;
      }
      // Rotate the token on privilege change: the pending session is deleted
      // and a fresh full session issued, so a fixated or leaked pending token
      // is worthless after verification.
      await repos.sessions.delete(session.id);
      const user = await repos.users.getById(session.userId);
      if (!user) { res.status(401).json({ success: false, error: 'not_authenticated' }); return; }
      const full = await createSession(repos, config, user, { mfaVerified: true });
      setSessionCookie(res, full.token, config.sessionTtlHours * 60 * 60 * 1000, isSecureRequest(req, config));
      res.json({ success: true, via, recoveryCodesLeft: result.recoveryCodesLeft, userId: session.userId, tenantId: session.tenantId, email: user?.email, isAdmin: config.adminUserIds.includes(session.userId) });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Email fallback for the second factor: a 6-digit single-use code to the
  // account's own registered address. Offered only when a live sender is
  // configured; otherwise the route refuses rather than pretending to send.
  const emailCodePerUser = createRateLimiter(1, 60_000);          // one code a minute per account
  const emailCodePerAccount = createRateLimiter(5, 60 * 60_000);   // five an hour per address
  router.post('/auth/mfa/email/send', async (req: Request, res: Response) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const session = token ? await repos.sessions.getByTokenHash(hashToken(token)) : null;
      if (!session || !session.pendingMfa) { res.status(401).json({ success: false, error: 'mfa_not_pending' }); return; }
      if (session.expiresAt.getTime() <= Date.now()) {
        await repos.sessions.delete(session.id);
        res.status(401).json({ success: false, error: 'mfa_pending_expired' });
        return;
      }
      if (!emailCodeAvailable()) { res.status(409).json({ success: false, error: 'mfa_email_unavailable' }); return; }
      const user = await repos.users.getById(session.userId);
      if (!user) { res.status(401).json({ success: false, error: 'not_authenticated' }); return; }
      if (!emailCodePerUser.allow(`mfa-email-user:${user.id}`)
        || !emailCodePerAccount.allow(`mfa-email-account:${user.email.toLowerCase()}`)) {
        res.status(429).json({ success: false, error: 'too_many_attempts' });
        return;
      }
      const { code, expiresAt } = await issueEmailCode(repos, { userId: user.id, tenantId: user.tenantId, email: user.email });
      const sent = await emailSender!.send(emailCodeMessage(user.email, code, EMAIL_CODE_TTL_MINUTES));
      if (!sent.ok) {
        // Nothing was delivered: drop the code so no unused secret lingers.
        await repos.mfaEmail!.delete(user.id);
        res.status(502).json({ success: false, error: 'mfa_email_failed' });
        return;
      }
      // A freshly delivered code deserves a fresh attempt budget; earlier typos
      // in the same window would otherwise lock the person out again.
      mfaLimiter.reset(`mfa:${user.id}`);
      res.json({
        success: true,
        sent: true,
        email: maskEmail(user.email),
        expiresInMinutes: EMAIL_CODE_TTL_MINUTES,
        expiresAt: expiresAt.toISOString(),
      });
    } catch {
      res.status(500).json({ success: false, error: 'mfa_email_failed' });
    }
  });

  // Enrollment: any signed-in user may enroll; only admins are forced to.
  router.post('/auth/mfa/enroll/start', async (req: Request, res: Response) => {
    try {
      if (!req.auth) { res.status(401).json({ success: false, error: 'not_authenticated' }); return; }
      // Re-enrollment replaces the second factor: once MFA is enabled, a
      // session that never presented it (password-only, pre-enrollment, or
      // otherwise unverified) must not be able to swap the secret. First-time
      // bootstrap for an unenrolled account stays session-only.
      const existing = await repos.mfa.get(req.auth.userId);
      if (existing?.enabled && req.auth.mfaVerified !== true) {
        res.status(403).json({ success: false, error: 'mfa_verification_required' });
        return;
      }
      const { startEnrollment } = await import('./mfa');
      const r = await startEnrollment(repos, config.profileFieldKey, req.auth.userId, req.auth.tenantId, req.auth.email);
      res.json({ success: true, ...r });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.post('/auth/mfa/enroll/confirm', async (req: Request, res: Response) => {
    try {
      if (!req.auth) { res.status(401).json({ success: false, error: 'not_authenticated' }); return; }
      // Same replacement guard as enroll/start: confirming with a session
      // that lacks a verified second factor cannot activate a new secret
      // over an already-enabled one.
      const prior = await repos.mfa.get(req.auth.userId);
      if (prior?.enabled && req.auth.mfaVerified !== true) {
        res.status(403).json({ success: false, error: 'mfa_verification_required' });
        return;
      }
      const { code } = req.body || {};
      if (typeof code !== 'string' || !code.trim()) {
        res.status(400).json({ success: false, error: 'code required' });
        return;
      }
      const { confirmEnrollment } = await import('./mfa');
      const r = await confirmEnrollment(repos, config.profileFieldKey, req.auth.userId, code);
      if (!r) { res.status(400).json({ success: false, error: 'invalid_code' }); return; }
      // The authenticator was just proven in this session: count it.
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const session = token ? await repos.sessions.getByTokenHash(hashToken(token)) : null;
      if (session && !session.pendingMfa) {
        session.mfaVerified = true;
        if (repos.sessions.update) await repos.sessions.update(session);
      }
      res.json({ success: true, recoveryCodes: r.recoveryCodes });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.get('/auth/mfa/status', async (req: Request, res: Response) => {
    if (!req.auth) { res.status(401).json({ success: false, error: 'not_authenticated' }); return; }
    const { mfaStatus } = await import('./mfa');
    const st = await mfaStatus(repos, req.auth.userId);
    res.json({ success: true, ...st, required: config.adminUserIds.includes(req.auth.userId) });
  });

  router.get('/auth/me', (req: Request, res: Response) => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: 'not_authenticated' });
      return;
    }
    // userId is the account's own server-generated ID - shown on the Account
    // screen so the operator can grant admin access via ADMIN_USER_IDS. Own
    // ID is not sensitive; admin status is derived server-side from it.
    res.json({ success: true, ...req.auth, isAdmin: config.adminUserIds.includes(req.auth.userId) });
  });

  return router;
}
