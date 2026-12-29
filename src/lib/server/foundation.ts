/**
 * Foundation assembly: wires config, repositories, auth, entitlement guards
 * and billing webhooks into middleware/routers the main server mounts.
 * With AUTH_REQUIRED unset the guards no-op and the app behaves as before.
 */
import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { loadConfig, getPlan, assertSafeConfig, type FoundationConfig } from './config';
import type { FoundationRepos } from './repos/types';
import type { GatedAction } from './entitlement';
import { createMemoryRepos } from './repos/memory';
import { createAuthRouter, createSessionMiddleware } from './auth';
import { authorizeAndConsume, entitlementStatus, currentPeriodKey, usagePeriodKey, freemiumBaselineApplies, bonusAnalysesOf, FREEMIUM_INCLUDED_ANALYSES, TEST_COHORT_INCLUDED_ANALYSES, type AccessDecision } from './entitlement';
import { allowanceFor, grantAnalyses, MAX_BONUS_PER_PERIOD, MAX_GRANT_ANALYSES } from './analysisAllowance';
import { createWebhookRouter, createBillingApiRouter, MockBillingProvider, PaystackBillingProvider, type BillingProvider } from './billing';
import { applicationWithPackReview, evaluateReadiness, seedRequirementsForTender, type BidApplication, type Requirement } from './readiness';
import { randomBytes, createHash } from 'node:crypto';
import { AccountDeletionError, TenantWorkCoordinator } from './accountLifecycle';
import { verifyPassword } from './passwords';
import { removalBlockReason } from './accountRemoval';
import type { EmailSender } from './email/sender';

export interface Foundation {
  config: FoundationConfig;
  tenantWorkMiddleware: (req: Request, res: Response, next: NextFunction) => void;
  repos: FoundationRepos;
  /** Rejects cross-origin state-changing requests. Mount before routes. */
  originCheckMiddleware: (req: Request, res: Response, next: NextFunction) => void;
  /** Attaches req.auth from the session cookie. Mount before routes. */
  sessionMiddleware: (req: Request, res: Response, next: NextFunction) => void;
  /** Auth + entitlement guards for spend-bearing routes. Mount after sessionMiddleware. */
  guardMiddleware: (req: Request, res: Response, next: NextFunction) => void;
  /** Recovery mode after a database restore: refuses API traffic while
   *  RESTORE_RECONCILIATION=required. Mount before all API routers, with
   *  /api/health exempted at the mount site. */
  restoreReconciliationMiddleware: (req: Request, res: Response, next: NextFunction) => void;
  /**
   * Sets Cache-Control: no-store on API responses. Authenticated and
   * tenant-scoped payloads (auth/me, profile, tenant feeds) must never sit in
   * the browser HTTP cache or a shared intermediary: the service worker is a
   * second boundary, not the only one.
   */
  apiCacheHeaders: (req: Request, res: Response, next: NextFunction) => void;
  /**
   * May this request consume a paid SerpApi lookup? True only for a signed-in
   * tenant with an active subscription and allowance remaining - in EVERY mode,
   * so the public demo can never burn paid credits. In guarded mode the guard
   * already consumed the allowance for this request, so no double count.
   */
  serpApiAccess: (req: Request) => Promise<boolean>;
  /** /api/auth/* and /api/account. */
  router: Router;
  /** /api/billing/webhook/:provider - mount BEFORE express.json(). */
  webhookRouter: Router;
  /**
   * May this request spend paid cloud AI (Gemini) credits? True only for a
   * signed-in tenant with an active subscription and analysis allowance
   * remaining - in EVERY mode, like SerpApi. Claims the analysis allowance
   * exactly once per request (reusing the guard's claim when present) and
   * fails closed when metering cannot be confirmed.
   */
  cloudLlmAccess: (req: Request) => Promise<boolean>;
  /**
   * Give back a unit this request consumed when the paid resource turned out
   * not to be used (missing provider key, failed upstream lookup, pipeline
   * error). Safe to call when nothing was consumed.
   */
  releaseConsumption: (req: Request, action: GatedAction) => Promise<void>;
  /** Require a signed-in account in EVERY mode (not only AUTH_REQUIRED). */
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  /**
   * Require an operator account (user ID in ADMIN_USER_IDS). 401 signed-out,
   * 403 non-admin. Gates technical/platform surfaces server-side.
   */
  requireAdmin: (req: Request, res: Response, next: NextFunction) => void;
  /** True when this request's account is an operator. */
  isAdmin: (req: Request) => boolean;
  /** /api/admin/* read-only operator endpoints (requireAdmin applied inside). */
  adminRouter: Router;
}

/** Marker for units the guard/access helpers consumed on behalf of a request. */
const CONSUMED = Symbol.for('tenderagent.consumed');
function markConsumed(req: Request, action: GatedAction, periodKey: string): void {
  (req as any)[CONSUMED] = { ...(req as any)[CONSUMED], [action]: periodKey };
}

/** Spend-bearing routes and the usage action they consume. */
const GUARDED_ROUTES: Array<{ method: string; path: string; action: GatedAction | null }> = [
  { method: 'POST', path: '/api/analyze', action: 'analysis' },
  { method: 'POST', path: '/api/parse-document', action: null }, // account boundary only, no external cost
];

/**
 * Webhook providers from config. No shared public default secret: a known
 * secret lets anyone forge subscription activations. In development with no
 * MOCK_BILLING_SECRET set, a random per-boot secret is generated and logged
 * for local testing. In production with no secret, the mock webhook is
 * disabled entirely (fail closed).
 */
function defaultBillingProviders(config: FoundationConfig): BillingProvider[] {
  // Real provider first: when a Paystack secret is configured its webhook is
  // the only billing source; the mock stays a development tool.
  if (config.paystackSecretKey) {
    const stdPlan = config.plans.find((p) => p.id === 'standard_monthly');
    return [new PaystackBillingProvider(config.paystackSecretKey, config.paystackPlanCode, stdPlan?.priceCentsZAR, fetch, stdPlan?.id)];
  }
  if (config.mockBillingSecret) return [new MockBillingProvider(config.mockBillingSecret)];
  if (process.env.NODE_ENV === 'production') {
    console.warn('[foundation] No billing webhook secret configured - mock billing provider DISABLED in production.');
    return [];
  }
  const bootSecret = randomBytes(24).toString('base64url');
  console.warn('[foundation] MOCK_BILLING_SECRET not set - generated a random per-boot secret for local testing (see server log, not committed).');
  return [new MockBillingProvider(bootSecret)];
}

export interface FoundationOptions {
  /** Injectable fetch for provider API calls (tests); defaults to global fetch. */
  fetchImpl?: typeof fetch;
  config?: FoundationConfig;
  repos?: FoundationRepos;
  providers?: BillingProvider[];
  /** Test injection only; production uses the fixed two-minute lease bound. */
  requestLeaseMs?: number;
  eraseEphemeral?: (tenantId: string) => void;
  /** Outbound email, used for the emailed second-factor code. When it is absent
   *  or does not deliver, the email option reports itself unavailable. */
  emailSender?: EmailSender;
}

export function createFoundation(options: FoundationOptions = {}): Foundation {
  const config = options.config || loadConfig();
  assertSafeConfig(config);
  if (process.env.NODE_ENV === 'production' && !config.authRequired) {
    console.warn('[foundation] Production boot with AUTH_REQUIRED unset: account guards no-op (demo posture). ' +
      'Paid API calls remain restricted per call to active subscribers with allowance remaining.');
  }
  const repos = options.repos || createMemoryRepos();
  const providers = options.providers || defaultBillingProviders(config);

  const resolveSessionMiddleware = createSessionMiddleware(repos);
  const sessionMiddleware = async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (repos.pilot && req.path.startsWith('/api/')) {
        const campaign = await repos.pilot.campaign();
        if (campaign) {
          if (config.betaCampaign && !config.betaCampaign.managed) throw new Error('conflicting_beta_configuration');
          config.betaCampaign = { ...campaign, managed: true, invites: [] };
        } else if (config.betaCampaign?.managed) throw new Error('managed_campaign_missing');
      }
      await resolveSessionMiddleware(req, res, next);
    } catch { res.status(503).json({ success: false, error: 'account_service_unavailable' }); }
  };
  const coordinator = new TenantWorkCoordinator(30_000, 64, options.requestLeaseMs);
  const tenantWorkMiddleware = (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth || !config.accountDeletionEnabled) { next(); return; }
    const tenantId = req.auth.tenantId;
    void coordinator.run(tenantId, req.method === 'DELETE' && req.path === '/api/account', async () => {
      if (!await repos.tenants.getById(tenantId)) {
        res.status(401).json({ success: false, error: 'authentication_required' }); return;
      }
      await new Promise<void>((resolve) => {
        if (res.destroyed) { resolve(); return; } // handler has not started
        // end is handler completion intent even if the client has left and
        // the socket can no longer emit finish. Never release on close alone.
        const originalEnd = res.end;
        res.end = function (this: Response, ...args: any[]) {
          try { return (originalEnd as any).apply(this, args); }
          finally { resolve(); }
        } as typeof res.end;
        res.once('finish', resolve); next();
      });
    }).catch((e) => {
      const err = e instanceof AccountDeletionError ? e : new AccountDeletionError('account_unavailable', 503);
      if (!res.headersSent && !res.destroyed) res.status(err.status).json({ success: false, error: err.code });
    });
  };
  const authRouter = createAuthRouter(repos, config, { emailSender: options.emailSender });
  const webhookRouter = createWebhookRouter(providers, repos);

  const originCheckMiddleware = (req: Request, res: Response, next: NextFunction) => {
    // State-changing API calls must come from our own origin when an Origin
    // header is supplied (browsers always send it cross-site). SameSite=Lax
    // cookies are the first line; this is the explicit second line.
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    if (req.path.startsWith('/api/billing/webhook')) return next(); // HMAC-verified, server-to-server
    const origin = req.headers.origin;
    if (origin) {
      try {
        const originUrl = new URL(origin);
        // Allow same-host requests always. When PUBLIC_ORIGIN is configured
        // (front-door proxy), also allow that origin: exact match, or same
        // scheme + host so a proxied deploy keeps working even if the upstream
        // Host differs. Look-alike schemes and hosts stay rejected.
        const publicOriginUrl = config.publicOrigin ? new URL(config.publicOrigin) : null;
        const allowed = originUrl.host === req.headers.host
          || (publicOriginUrl !== null && (origin === config.publicOrigin
            || (originUrl.host === publicOriginUrl.host && originUrl.protocol === publicOriginUrl.protocol)));
        if (!allowed) {
          res.status(403).json({ success: false, error: 'origin_forbidden' });
          return;
        }
      } catch {
        res.status(403).json({ success: false, error: 'origin_forbidden' });
        return;
      }
    }
    next();
  };

  const serpApiAccess = async (req: Request): Promise<boolean> => {
    if (!req.auth) return false;
    try {
      if ((await repos.entitlements.get(req.auth.tenantId))?.planId === 'test_cohort') return false;
      // Exactly once, in every mode: reuse this request's existing claim when
      // the route guard already made one (AUTH_REQUIRED mode); otherwise claim
      // the allowance here. A call on an unguarded route can never run
      // unmetered, and a guarded route never double-counts.
      if ((req as any)[CONSUMED]?.serpapi) return true;
      const decision: AccessDecision = await authorizeAndConsume(repos, config, req.auth.tenantId, 'serpapi');
      if (decision.allowed) markConsumed(req, 'serpapi', decision.periodKey!);
      return decision.allowed;
    } catch (err) {
      // Fail closed: when usage metering cannot be confirmed, no paid credits burn.
      console.error('[foundation] SerpApi metering failed - paid lookup denied:', err);
      return false;
    }
  };

  const cloudLlmAccess = async (req: Request): Promise<boolean> => {
    if (!req.auth) return false;
    try {
      if ((await repos.entitlements.get(req.auth.tenantId))?.planId === 'test_cohort') return false;
      // Exactly once, in every mode - same shape as serpApiAccess. Previously
      // this only CHECKED status while the analysis allowance was consumed by
      // the guarded-mode middleware alone, so with AUTH_REQUIRED unset an
      // active subscriber's Gemini usage was unmetered. Now the allowance is
      // claimed atomically here whenever the guard did not already claim it.
      if ((req as any)[CONSUMED]?.analysis) return true;
      const decision: AccessDecision = await authorizeAndConsume(repos, config, req.auth.tenantId, 'analysis');
      if (decision.allowed) markConsumed(req, 'analysis', decision.periodKey!);
      return decision.allowed;
    } catch (err) {
      // Fail closed: when usage metering cannot be confirmed, no paid credits burn.
      console.error('[foundation] cloud LLM metering failed - paid call denied:', err);
      return false;
    }
  };

  const releaseConsumption = async (req: Request, action: GatedAction): Promise<void> => {
    const consumed = (req as any)[CONSUMED];
    if (!req.auth || !consumed?.[action]) return;
    const periodKey = consumed[action];
    consumed[action] = false;
    await repos.usage.release(req.auth.tenantId, periodKey, action === 'analysis' ? 'analyses' : 'serpapiLookups');
  };

  const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: 'authentication_required' });
      return;
    }
    next();
  };

  /**
   * Operator gate for technical/platform surfaces. Membership comes from
   * server-generated user IDs in ADMIN_USER_IDS (operator-set in the
   * deployment environment), never from self-asserted emails. Default empty:
   * no account has admin access until the operator explicitly grants it.
   */
  const requireAdmin = (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: 'authentication_required' });
      return;
    }
    if (!config.adminUserIds.includes(req.auth.userId)) {
      res.status(403).json({ success: false, error: 'admin_required' });
      return;
    }
    // Admin MFA enforcement (owner requirement): admin routes need a session
    // whose second factor was verified - enrollment plus a fresh verified
    // sign-in both set this. A pending-MFA session never reaches req.auth.
    if (config.adminMfaEnforced && req.auth.mfaVerified !== true) {
      res.status(403).json({ success: false, error: 'mfa_verification_required' });
      return;
    }
    next();
  };

  const isAdmin = (req: Request): boolean =>
    Boolean(req.auth) && config.adminUserIds.includes(req.auth!.userId);

  // Read-only, aggregate-only operator overview. No per-tenant rows, no
  // emails, no secrets: counts and usage totals are sufficient for the
  // settings/performance surface Eric asked for.
  const adminRouter = Router();
  adminRouter.get('/overview', requireAdmin, async (req: Request, res: Response) => {
    try {
      const overview = await repos.stats.overview(currentPeriodKey(new Date()));
      res.json({ success: true, overview });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Paid clients: operator-only list for control and audit. Amount is the plan
  // price from our own config; the store holds no card data, only Paystack's
  // event types, times and subscription reference.
  adminRouter.get('/paid-clients', requireAdmin, async (req: Request, res: Response) => {
    try {
      const raw = await repos.stats.paidClients();
      const now = new Date();
      const clients = raw.flatMap(r => {
        const plan = getPlan(r.entitlement.planId, config.plans);
        if (!plan || plan.priceCentsZAR <= 0) return [];
        const times = r.events.map(e => +new Date(e.occurredAt));
        return [{
          tenantId: r.entitlement.tenantId, email: r.email, companyName: r.companyName,
          plan: plan.name, planId: plan.id, amountZAR: plan.priceCentsZAR / 100, interval: plan.interval,
          status: entitlementStatus(r.entitlement, config, now), rawStatus: r.entitlement.status,
          startedAt: times.length ? new Date(Math.min(...times)).toISOString() : null,
          nextRenewal: r.entitlement.currentPeriodEnd ? new Date(r.entitlement.currentPeriodEnd).toISOString() : null,
          cancelAtPeriodEnd: r.entitlement.cancelAtPeriodEnd, refundedAt: r.entitlement.refundedAt ? new Date(r.entitlement.refundedAt).toISOString() : null,
          provider: r.entitlement.providerName, subscriptionRef: r.entitlement.providerSubscriptionRef,
          lastChangedAt: new Date(r.entitlement.updatedAt).toISOString(),
          audit: r.events.slice(0, 25).map(e => ({ at: new Date(e.occurredAt).toISOString(), type: e.type, provider: e.provider, eventId: e.eventId })),
        }];
      }).sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));
      console.log(`[admin] paid-clients viewed by=${req.auth!.userId} rows=${clients.length}`);
      res.json({ success: true, clients });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // App-managed pilot: requireAdmin is ID-based, never an email bootstrap.
  const pilotOperatorAttempts = new Map<string, { count: number; until: number }>();
  const pilotWriteLimit = (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    for (const [id, v] of pilotOperatorAttempts) if (v.until <= now) pilotOperatorAttempts.delete(id);
    const key = req.auth!.userId, value = pilotOperatorAttempts.get(key) || { count: 0, until: now + 60000 };
    if (value.count >= 20) { res.status(429).json({ success: false, error: 'too_many_attempts' }); return; }
    value.count++; pilotOperatorAttempts.set(key, value); next();
  };
  adminRouter.get('/beta', requireAdmin, async (req: Request, res: Response) => {
    if (!repos.pilot) { res.status(409).json({ success: false, error: 'pilot_store_unavailable' }); return; }
    try {
      const query = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : '';
      res.json({ success: true, campaign: await repos.pilot.campaign(), accounts: await repos.pilot.accounts(query), changes: await repos.pilot.changes(), legacyConfigured: Boolean(config.betaCampaign && !config.betaCampaign.managed) });
    } catch { res.status(503).json({ success: false, error: 'pilot_status_unavailable' }); }
  });
  // Operator account removal. The Madimo portal gained the same control on
  // 10 Dec 2026; this is the TenderAgent equivalent. Every rule is enforced
  // here, not in the panel: a crafted request from a non-admin is refused, an
  // operator cannot remove themselves, the last administrator cannot be
  // removed, and the confirm step must name the account by its email.
  adminRouter.get('/accounts/removed', requireAdmin, async (_req: Request, res: Response) => {
    if (!repos.accountRemoval) { res.status(409).json({ success: false, error: 'account_removal_unavailable' }); return; }
    try {
      res.json({ success: true, removed: await repos.accountRemoval.list(20) });
    } catch { res.status(503).json({ success: false, error: 'removed_list_unavailable' }); }
  });

  adminRouter.post('/accounts/remove', requireAdmin, pilotWriteLimit, async (req: Request, res: Response) => {
    if (!repos.accountRemoval) { res.status(409).json({ success: false, error: 'account_removal_unavailable' }); return; }
    const { userId, tenantId, confirmation } = req.body || {};
    if (typeof userId !== 'string' || typeof tenantId !== 'string') {
      res.status(400).json({ success: false, error: 'account_required' }); return;
    }
    const target = await repos.users.getById(userId).catch(() => null);
    const tenant = await repos.tenants.getById(tenantId).catch(() => null);
    if (!target || !tenant || target.tenantId !== tenantId) {
      res.status(404).json({ success: false, error: 'account_not_found' }); return;
    }
    // The confirm step names the account: a mismatched address removes nothing.
    if (typeof confirmation !== 'string' || confirmation.trim().toLowerCase() !== target.email.toLowerCase()) {
      res.status(400).json({ success: false, error: 'confirmation_must_name_the_account', account: { email: target.email, companyName: tenant.companyName } });
      return;
    }
    const targetIsAdmin = config.adminUserIds.includes(target.id);
    const otherExistingAdminCount = targetIsAdmin
      ? (await Promise.all(config.adminUserIds.filter(id => id !== target.id).map(id => repos.users.getById(id).catch(() => null)))).filter(Boolean).length
      : 0;
    const blocked = removalBlockReason({
      targetUserId: target.id,
      actorUserId: req.auth!.userId,
      targetIsAdmin,
      otherExistingAdminCount,
    });
    if (blocked) { res.status(400).json({ success: false, error: blocked }); return; }
    const actor = await repos.users.getById(req.auth!.userId).catch(() => null);
    try {
      // The same shape DELETE /api/account uses: take the tenant's exclusive
      // work lease so no in-flight request is still holding this tenant's state,
      // and erase the in-process ephemeral data once the rows are gone. Without
      // the lease a removal could run underneath a request that is still
      // working on the account it is deleting.
      const removed = await coordinator.run(target.tenantId, true, async () => {
        const result = await repos.accountRemoval!.remove(
          { userId: target.id, tenantId: target.tenantId, email: target.email, companyName: tenant.companyName },
          { userId: req.auth!.userId, email: actor?.email || '' },
          new Date(),
        );
        options.eraseEphemeral?.(target.tenantId);
        return result;
      });
      res.json({ success: true, removed });
    } catch (err: any) {
      if (err instanceof AccountDeletionError) {
        res.status(err.status).json({ success: false, error: err.code });
        return;
      }
      const code = err?.message === 'account_not_found' ? 'account_not_found'
        : err?.message === 'billing_resolution_required' ? 'billing_resolution_required'
        : 'account_removal_unconfirmed';
      res.status(code === 'account_not_found' ? 404 : code === 'billing_resolution_required' ? 409 : 503).json({ success: false, error: code });
    }
  });

  adminRouter.post('/beta/start', requireAdmin, pilotWriteLimit, async (req: Request, res: Response) => {
    if (!repos.pilot || (config.betaCampaign && !config.betaCampaign.managed)) { res.status(409).json({ success: false, error: 'pilot_setup_unavailable' }); return; }
    if (req.body?.confirmation !== 'START SHARED SEVEN DAY BETA') { res.status(400).json({ success: false, error: 'confirmation_required' }); return; }
    const now = new Date();
    try {
      const campaign = await repos.pilot.start({ id: `pilot-${randomBytes(12).toString('hex')}`, startsAt: now.toISOString(), endsAt: new Date(+now + 7 * 86400000).toISOString(), createdBy: req.auth!.userId });
      config.betaCampaign = { ...campaign, managed: true, invites: [] };
      res.json({ success: true, campaign });
    } catch { await repos.pilot.failure(req.auth!.userId, 'start_failed', new Date()).catch(() => undefined); res.status(503).json({ success: false, error: 'pilot_start_unconfirmed' }); }
  });
  adminRouter.post('/beta/revoke', requireAdmin, pilotWriteLimit, async (req: Request, res: Response) => {
    const { userId, tenantId } = req.body || {};
    if (!repos.pilot || typeof userId !== 'string' || typeof tenantId !== 'string' || req.body?.confirmation !== 'REVOKE BETA ACCESS') { res.status(400).json({ success: false, error: 'account_confirmation_required' }); return; }
    try { await repos.pilot.revoke(userId, tenantId, req.auth!.userId, new Date()); res.json({ success: true }); }
    catch { await repos.pilot.failure(req.auth!.userId, 'revoke_failed', new Date()).catch(() => undefined); res.status(409).json({ success: false, error: 'beta_revoke_not_confirmed' }); }
  });
  adminRouter.post('/beta/issue', requireAdmin, pilotWriteLimit, async (req: Request, res: Response) => {
    if (!repos.pilot || (config.betaCampaign && !config.betaCampaign.managed)) { res.status(409).json({ success: false, error: 'pilot_setup_unavailable' }); return; }
    const { userId, tenantId } = req.body || {};
    if (typeof userId !== 'string' || typeof tenantId !== 'string' || req.body?.confirmation !== 'ISSUE ACCOUNT BOUND CODE') { res.status(400).json({ success: false, error: 'account_confirmation_required' }); return; }
    try {
      const campaign = await repos.pilot.campaign();
      if (!campaign) { res.status(409).json({ success: false, error: 'pilot_not_started' }); return; }
      const code = randomBytes(24).toString('base64url');
      await repos.pilot.issue({ userId, tenantId, campaignId: campaign.id, codeHash: createHash('sha256').update(code).digest('hex'), issuedBy: req.auth!.userId, issuedAt: new Date().toISOString(), redeemedAt: null });
      res.json({ success: true, code, userId, tenantId, endsAt: campaign.endsAt });
    } catch { await repos.pilot.failure(req.auth!.userId, 'issue_failed', new Date()).catch(() => undefined); res.status(409).json({ success: false, error: 'pilot_code_not_issued' }); }
  });

  // Operator-granted complimentary tester access. No billing provider is
  // involved: a grant writes a test_cohort entitlement directly, attributed
  // to the granting operator, time-bounded and revocable. Server-side
  // requireAdmin on every route; grants are inert until an operator (Eric)
  // makes one - this mechanism alone activates nothing.
  adminRouter.post('/test-access/grant', requireAdmin, async (req: Request, res: Response) => {
    // Legacy grants must not bypass campaign dates/account-bound redemption.
    res.status(409).json({ success: false, error: 'beta_code_redemption_required' });
  });

  adminRouter.post('/test-access/revoke', requireAdmin, async (req: Request, res: Response) => {
    try {
      const { email } = req.body || {};
      if (typeof email !== 'string' || !email.includes('@')) {
        res.status(400).json({ success: false, error: 'valid email required' });
        return;
      }
      const user = await repos.users.getByEmail(email.toLowerCase());
      if (!user) {
        res.status(404).json({ success: false, error: 'no account with that email' });
        return;
      }
      const ent = await repos.entitlements.get(user.tenantId);
      if (!ent || ent.planId !== 'test_cohort' || ent.status !== 'active') {
        res.status(404).json({ success: false, error: 'no active tester grant for that account' });
        return;
      }
      const now = new Date();
      await repos.entitlements.put({ ...ent, status: 'cancelled', updatedAt: now });
      console.log(`[admin] test-access REVOKE tenant=${user.tenantId} email=${email.toLowerCase()} by=${req.auth!.userId} at=${now.toISOString()}`);
      res.json({ success: true, tenantId: user.tenantId, status: 'cancelled' });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  adminRouter.get('/test-access/status', requireAdmin, async (req: Request, res: Response) => {
    try {
      const email = typeof req.query.email === 'string' ? req.query.email : '';
      if (!email.includes('@')) {
        res.status(400).json({ success: false, error: 'valid email query required' });
        return;
      }
      const user = await repos.users.getByEmail(email.toLowerCase());
      if (!user) {
        res.status(404).json({ success: false, error: 'no account with that email' });
        return;
      }
      const ent = await repos.entitlements.get(user.tenantId);
      res.json({
        success: true,
        tenantId: user.tenantId,
        entitlement: ent
          ? { planId: ent.planId, status: ent.status, currentPeriodEnd: ent.currentPeriodEnd, effectiveStatus: entitlementStatus(ent, config, new Date()) }
          : { effectiveStatus: 'none' },
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Operator analysis allowance. A bounded top-up for ONE account, resolved
  // server-side from its email: the caller cannot name a tenant, a plan, a
  // period or a counter. The consumed count is never rewritten (usage history
  // stays true) and the entitlement row, plan and billing are never touched.
  // The confirmation must repeat the account's own email, so a mistyped
  // address cannot top up the wrong tester, and every grant is logged with the
  // operator's user id.
  adminRouter.get('/analyses', requireAdmin, async (req: Request, res: Response) => {
    const email = typeof req.query.email === 'string' ? req.query.email : '';
    if (!email.includes('@')) { res.status(400).json({ success: false, error: 'valid_email_required' }); return; }
    try {
      const allowance = await allowanceFor(repos, config, email, new Date());
      if (!allowance) { res.status(404).json({ success: false, error: 'account_not_found' }); return; }
      console.log(`[admin] analyses viewed by=${req.auth!.userId} account=${allowance.email}`);
      res.json({ success: true, allowance, maxGrant: MAX_GRANT_ANALYSES, maxBonus: MAX_BONUS_PER_PERIOD });
    } catch {
      res.status(503).json({ success: false, error: 'allowance_unavailable' });
    }
  });

  adminRouter.post('/analyses/grant', requireAdmin, pilotWriteLimit, async (req: Request, res: Response) => {
    const now = new Date();
    try {
      const result = await grantAnalyses(repos, config, req.body || {}, now);
      if (!result.ok) {
        const status = result.error === 'account_not_found' ? 404
          : result.error === 'period_bonus_cap_reached' ? 409
          : 400;
        res.status(status).json({ success: false, error: result.error, ...(result.account ? { account: result.account } : {}) });
        return;
      }
      console.log(`[admin] analyses GRANT by=${req.auth!.userId} account=${result.before.email} amount=${result.amount} period=${result.before.periodKey} used=${result.before.used} included=${result.before.included} bonus=${result.before.bonus}->${result.after.bonus} at=${now.toISOString()}`);
      res.json({ success: true, amount: result.amount, allowance: result.after });
    } catch {
      res.status(503).json({ success: false, error: 'grant_unconfirmed' });
    }
  });

  const accountRouter = Router();
  const deletionAttempts = new Map<string, { count: number; until: number }>();
  accountRouter.delete('/account', async (req: Request, res: Response) => {
    if (!req.auth) { res.status(401).json({ success: false, error: 'authentication_required' }); return; }
    if (!config.accountDeletionEnabled) { res.status(409).json({ success: false, error: 'account_deletion_not_enabled' }); return; }
    if (!repos.accountDeletion) { res.status(409).json({ success: false, error: 'account_deletion_unavailable_for_store' }); return; }
    const now = Date.now();
    for (const [key, value] of deletionAttempts) if (value.until <= now) deletionAttempts.delete(key);
    const attempt = deletionAttempts.get(req.auth.userId) || { count: 0, until: now + 10 * 60_000 };
    if (attempt.count >= 5) { res.status(429).json({ success: false, error: 'too_many_attempts' }); return; }
    attempt.count++; deletionAttempts.set(req.auth.userId, attempt);
    const { password, confirmation } = req.body || {};
    if (confirmation !== 'DELETE MY ACCOUNT' || typeof password !== 'string') {
      res.status(400).json({ success: false, error: 'explicit_confirmation_and_password_required' }); return;
    }
    try {
      const user = await repos.users.getById(req.auth.userId);
      if (!user || !await verifyPassword(password, user.passwordHash)) {
        res.status(403).json({ success: false, error: 'reauthentication_failed' }); return;
      }
      await repos.accountDeletion.erase(req.auth.tenantId);
      options.eraseEphemeral?.(req.auth.tenantId);
      res.setHeader('Set-Cookie', 'ta_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
      res.json({ success: true, message: 'Account and active workspace data deleted. Provider recovery copies follow their separate retention rules.' });
    } catch (e) {
      const err = e instanceof AccountDeletionError ? e : new AccountDeletionError('account_deletion_failed', 503);
      res.status(err.status).json({ success: false, error: err.code });
    }
  });

  accountRouter.get('/account', async (req: Request, res: Response) => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: 'not_authenticated' });
      return;
    }
    const now = new Date();
    const ent = await repos.entitlements.get(req.auth.tenantId);
    // Freemium baseline users (no subscription, or a lapsed beta cohort row)
    // consume calendar-month usage, never the beta campaign window key.
    const onFreemium = freemiumBaselineApplies(ent, config, now);
    const usage = await repos.usage.get(req.auth.tenantId, onFreemium ? currentPeriodKey(now) : usagePeriodKey(ent, now));
    const plan = getPlan(ent?.planId, config.plans);
    // An operator grant raises this period's allowance; the used count above is
    // what the account actually consumed and is never rewritten.
    const bonus = bonusAnalysesOf(usage);
    res.json({
      success: true,
      account: {
        beta: { redeemAvailable: Boolean(repos.beta && config.betaCampaign && (config.betaCampaign.managed || config.betaCampaign.invites.length > 0) && now >= new Date(config.betaCampaign.startsAt) && now < new Date(config.betaCampaign.endsAt)),
          endsAt: config.betaCampaign?.endsAt || null },
        accountDeletionAvailable: config.accountDeletionEnabled && Boolean(repos.accountDeletion),
        // Whether card checkout is connected server-side, so the UI can label
        // the Paystack option honestly before any click (no advertise-then-503).
        paymentsAvailable: Boolean(config.paystackSecretKey && config.paystackPlanCode),
        tenantId: req.auth.tenantId,
        email: req.auth.email,
        entitlement: ent
          ? { ...ent, effectiveStatus: entitlementStatus(ent, config, now) }
          : { effectiveStatus: 'none' },
        freemium: onFreemium ? { includedAnalyses: FREEMIUM_INCLUDED_ANALYSES + bonus, resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString() } : null,
        usage: { ...usage, bonusAnalyses: bonus },
        // Own plan's usage allowances only. No plan catalog or pricing here.
        allowances: plan
          ? { includedAnalyses: (ent?.planId === 'test_cohort' ? TEST_COHORT_INCLUDED_ANALYSES : plan.includedAnalyses) + (onFreemium ? 0 : bonus), includedSerpapiLookups: ent?.planId === 'test_cohort' ? 0 : plan.includedSerpapiLookups }
          : null,
      },
    });
  });

  // No plaintext invite code is stored or logged. Account ID, not self-asserted
  // signup email, binds an operator-approved invite. Campaign is off by default.
  const betaAttempts = new Map<string, { count: number; until: number }>();
  accountRouter.post('/beta/redeem', requireAuth, async (req: Request, res: Response) => {
    const now = new Date(), c = config.betaCampaign;
    const key = req.auth!.userId;
    for (const [id, a] of betaAttempts) if (a.until <= now.getTime()) betaAttempts.delete(id);
    const attempts = betaAttempts.get(key) || { count: 0, until: now.getTime() + 600000 };
    if (attempts.count >= 5 || (!betaAttempts.has(key) && betaAttempts.size >= 10000)) {
      res.status(429).json({ success: false, error: 'too_many_attempts' }); return;
    }
    attempts.count++; betaAttempts.set(key, attempts);
    const code = req.body?.code;
    if (c?.managed && repos.pilot) {
      if (typeof code !== 'string' || code.length < 24 || code.length > 256) { res.status(400).json({ success: false, error: 'invalid_or_expired_beta_code' }); return; }
      try {
        const ent = await repos.pilot.redeem(key, createHash('sha256').update(code).digest('hex'), now);
        if (entitlementStatus(ent, config, new Date()) !== 'active') { res.status(409).json({ success: false, error: 'beta_access_unavailable' }); return; }
        res.json({ success: true, endsAt: ent.currentPeriodEnd });
      } catch { res.status(400).json({ success: false, error: 'invalid_or_expired_beta_code' }); }
      return;
    }
    if (!c || !repos.beta || now < new Date(c.startsAt) || now >= new Date(c.endsAt)
      || typeof code !== 'string' || code.length < 24 || code.length > 256
      || !c.invites.some(i => i.userId === key && i.codeHash === createHash('sha256').update(code).digest('hex'))) {
      res.status(400).json({ success: false, error: 'invalid_or_expired_beta_code' }); return;
    }
    try {
      await repos.beta.redeem({ tenantId: req.auth!.tenantId, planId: 'test_cohort', status: 'active',
        currentPeriodEnd: new Date(c.endsAt), cancelAtPeriodEnd: true, providerName: 'operator_comp',
        providerSubscriptionRef: `beta:${c.id}`, refundedAt: null, lastEventAt: now,
        lastEventId: `beta:${c.id}`, updatedAt: now });
      const ent = await repos.entitlements.get(req.auth!.tenantId);
      if (ent?.providerSubscriptionRef !== `beta:${c.id}` || entitlementStatus(ent, config, new Date()) !== 'active') {
        res.status(409).json({ success: false, error: 'beta_access_unavailable' }); return;
      }
      res.json({ success: true, endsAt: ent.currentPeriodEnd });
    } catch { res.status(503).json({ success: false, error: 'beta_redemption_unavailable' }); }
  });

  // Bid applications: per-tenant drafts with readiness evaluation. Always
  // require a signed-in account - this is private business data in every mode.

/** A 'ready' application must never stay ready once its checklist no longer
 *  evaluates ready (e.g. a new open requirement was added). Recompute after
 *  every requirement mutation. */
function applyReadyInvariant(app: BidApplication): void {
  if (app.state === 'ready' && !evaluateReadiness(app).ready) {
    app.state = 'draft';
  }
}

  const applicationsRouter = Router();
  applicationsRouter.use((req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: 'authentication_required' });
      return;
    }
    next();
  });

  applicationsRouter.post('/', async (req: Request, res: Response) => {
    const { tenderRef, title, rawText } = req.body || {};
    if (typeof tenderRef !== 'string' || !tenderRef.trim() || typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ success: false, error: 'tenderRef and title required' });
      return;
    }
    if(typeof rawText==='string'&&rawText.length>2_000_000){res.status(413).json({success:false,error:'Document text too large; review the complete pack manually.'});return;}
    const now = new Date();
    const app: BidApplication = {
      id: randomBytes(12).toString('hex'),
      tenantId: req.auth!.tenantId,
      tenderRef: tenderRef.trim(),
      title: title.trim(),
      state: 'draft',
      // Compulsory-requirement starters: only officially verified rules, each
      // with its source; uncertain applicability stays needs_review.
      requirements: seedRequirementsForTender({ tenderRef: tenderRef.trim(), rawText: typeof rawText === 'string' ? rawText : undefined }),
      createdAt: now,
      updatedAt: now,
    };
    await repos.applications.create(app);
    res.json({ success: true, application: app, readiness: evaluateReadiness(app) });
  });

  applicationsRouter.get('/', async (req: Request, res: Response) => {
    const apps = await repos.applications.listByTenant(req.auth!.tenantId);
    res.json({ success: true, applications: apps.map(applicationWithPackReview) });
  });

  applicationsRouter.get('/:id', async (req: Request, res: Response) => {
    let app = await repos.applications.getById(req.auth!.tenantId, req.params.id);
    if (!app) {
      res.status(404).json({ success: false, error: 'not_found' });
      return;
    }
    app=applicationWithPackReview(app);
    res.json({ success: true, application: app, readiness: evaluateReadiness(app) });
  });

  // Self-serve erasure of one bid draft. Tenant-scoped: another account's
  // draft id is indistinguishable from a missing one.
  applicationsRouter.delete('/:id', async (req: Request, res: Response) => {
    let app = await repos.applications.getById(req.auth!.tenantId, req.params.id);
    if (!app) {
      res.status(404).json({ success: false, error: 'not_found' });
      return;
    }
    await repos.applications.delete(req.auth!.tenantId, req.params.id);
    res.json({ success: true, message: 'Bid draft deleted.' });
  });

  applicationsRouter.post('/:id/requirements', async (req: Request, res: Response) => {
    let app = await repos.applications.getById(req.auth!.tenantId, req.params.id);
    if (!app) {
      res.status(404).json({ success: false, error: 'not_found' });
      return;
    }
    app=applicationWithPackReview(app);
    const { label, sourceType, sourceReference } = req.body || {};
    if (typeof label !== 'string' || !label.trim() || typeof sourceReference !== 'string' || !sourceReference.trim()) {
      res.status(400).json({ success: false, error: 'label and sourceReference required - every requirement names its tender clause or official rule' });
      return;
    }
    const requirement: Requirement = {
      id: `req-${randomBytes(6).toString('hex')}`,
      label: label.trim(),
      source: {
        type: sourceType === 'tender_clause' ? 'tender_clause' : 'official_rule',
        reference: sourceReference.trim(),
      },
      status: 'missing',
    };
    app.requirements.push(requirement);
    applyReadyInvariant(app);
    app.updatedAt = new Date();
    await repos.applications.put(app);
    res.json({ success: true, application: app, readiness: evaluateReadiness(app) });
  });

  // A human marks a requirement satisfied and says with what evidence.
  applicationsRouter.post('/:id/requirements/:reqId/satisfy', async (req: Request, res: Response) => {
    let app = await repos.applications.getById(req.auth!.tenantId, req.params.id);
    if (!app) {
      res.status(404).json({ success: false, error: 'not_found' });
      return;
    }
    app=applicationWithPackReview(app);
    const requirement = app.requirements.find((r) => r.id === req.params.reqId);
    if (!requirement) {
      res.status(404).json({ success: false, error: 'requirement_not_found' });
      return;
    }
    const { evidenceNote } = req.body || {};
    if(typeof evidenceNote!=='string'||!evidenceNote.trim()){res.status(400).json({success:false,error:'evidenceNote required - record the documentary evidence or manual verification'});return;}
    requirement.status = 'satisfied';
    requirement.evidenceNote = evidenceNote.trim().slice(0,500);
    delete requirement.notApplicableReason;
    applyReadyInvariant(app);
    app.updatedAt = new Date();
    await repos.applications.put(app);
    res.json({ success: true, application: app, readiness: evaluateReadiness(app) });
  });

  // A human records that a requirement does not apply to this tender, with
  // the reason. This is an explicit applicability decision - it resolves the
  // blocker but is reported as not_applicable, never as satisfied evidence.
  applicationsRouter.post('/:id/requirements/:reqId/not-applicable', async (req: Request, res: Response) => {
    let app = await repos.applications.getById(req.auth!.tenantId, req.params.id);
    if (!app) {
      res.status(404).json({ success: false, error: 'not_found' });
      return;
    }
    app=applicationWithPackReview(app);
    const requirement = app.requirements.find((r) => r.id === req.params.reqId);
    if (!requirement) {
      res.status(404).json({ success: false, error: 'requirement_not_found' });
      return;
    }
    if(requirement.id==='req-pack-review'){res.status(400).json({success:false,error:'The complete tender pack review cannot be marked not applicable'});return;}
    const { reason } = req.body || {};
    if (typeof reason !== 'string' || !reason.trim()) {
      res.status(400).json({ success: false, error: 'reason required - record why this requirement does not apply to this tender' });
      return;
    }
    requirement.status = 'not_applicable';
    requirement.notApplicableReason = reason.trim().slice(0, 500);
    delete requirement.evidenceNote;
    applyReadyInvariant(app);
    app.updatedAt = new Date();
    await repos.applications.put(app);
    res.json({ success: true, application: app, readiness: evaluateReadiness(app) });
  });

  // The only path to 'ready': every requirement resolved - satisfied with evidence or recorded not applicable with a reason. Drafts save freely.
  applicationsRouter.post('/:id/mark-ready', async (req: Request, res: Response) => {
    let app = await repos.applications.getById(req.auth!.tenantId, req.params.id);
    if (!app) {
      res.status(404).json({ success: false, error: 'not_found' });
      return;
    }
    app=applicationWithPackReview(app);
    const readiness = evaluateReadiness(app);
    if (!readiness.ready) {
      res.status(409).json({ success: false, error: 'application_incomplete', readiness });
      return;
    }
    app.state = 'ready';
    app.updatedAt = new Date();
    await repos.applications.put(app);
    res.json({ success: true, application: app, readiness });
  });

  const router = Router();
  router.use(authRouter);
  router.use('/billing', createBillingApiRouter(config, repos, options.fetchImpl));
  router.use(accountRouter);
  router.use('/applications', applicationsRouter);

  const apiCacheHeaders = (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  };

  // Recovery mode after a database restore: refuse all API traffic (except
  // /api/health, exempted at the mount site) until completed deletions from
  // the operator's external record have been re-applied and the flag cleared.
  const restoreReconciliationMiddleware = (req: Request, res: Response, next: NextFunction) => {
    if (!config.restoreReconciliationRequired) { next(); return; }
    res.status(503).json({ success: false, error: 'restore_reconciliation_pending' });
  };

  const guardMiddleware = async (req: Request, res: Response, next: NextFunction) => {
    if (!config.authRequired && (!req.auth || (await repos.entitlements.get(req.auth.tenantId))?.planId !== 'test_cohort')) {
      next(); return;
    }
    const rule = GUARDED_ROUTES.find((r) => r.method === req.method && r.path === req.path);
    if (!rule) {
      next();
      return;
    }
    if (!req.auth) {
      res.status(401).json({ success: false, error: 'authentication_required' });
      return;
    }
    if (!rule.action) {
      next();
      return;
    }
    try {
      const decision = await authorizeAndConsume(repos, config, req.auth.tenantId, rule.action);
      if (decision.allowed) {
        markConsumed(req, rule.action, decision.periodKey!);
        const action = rule.action;
        res.once('finish', () => {
          if (res.statusCode >= 400) void releaseConsumption(req, action).catch(() => console.error('[foundation] Failed request allowance release unavailable'));
        });
      }
      if (!decision.allowed) {
        const status = decision.reason === 'plan_limit_reached' ? 429 : 402;
        res.status(status).json({ success: false, error: decision.reason, entitlementStatus: decision.status });
        return;
      }
      next();
    } catch (err) {
      console.error('[foundation] entitlement check failed:', err);
      res.status(500).json({ success: false, error: 'entitlement_check_failed' });
    }
  };

  return { config, repos, originCheckMiddleware, sessionMiddleware, tenantWorkMiddleware, apiCacheHeaders, restoreReconciliationMiddleware, guardMiddleware, serpApiAccess, cloudLlmAccess, releaseConsumption, requireAuth, requireAdmin, isAdmin, adminRouter, router, webhookRouter };
}
