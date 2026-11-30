/**
 * Billing provider abstraction. Only the mock provider is implemented; real
 * providers (Paystack / PayFast) plug in behind the same interface once their
 * exact subscription API and Eric's merchant eligibility are verified.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Router, raw } from 'express';
import type { FoundationRepos, NormalizedBillingEvent } from './repos/types';
import { applyBillingEvent, entitlementStatus } from './entitlement';

export interface BillingProvider {
  name: string;
  /** Provider-specific webhook signature header (Paystack sends x-paystack-signature). */
  signatureHeaderName: string;
  /** Verifies the raw request body and returns the normalized event, or null on bad signature/payload. */
  verifyAndNormalize(rawBody: Buffer, signatureHeader: string | undefined): NormalizedBillingEvent | null;
  /** Optional: look up the customer's subscription code via the provider API.
   *  Used after a paid charge whose payload carried no subscription_code so
   *  later subscription-object events can bind by the stored ref. */
  fetchSubscriptionCode?(customerCode: string): Promise<string | null>;
}

const VALID_TYPES = new Set([
  'subscription.activated', 'subscription.renewed', 'subscription.payment_failed',
  'subscription.cancellation_scheduled', 'subscription.cancelled', 'subscription.refunded',
]);

export class MockBillingProvider implements BillingProvider {
  name = 'mock';
  signatureHeaderName = 'x-billing-signature';
  constructor(private secret: string) {}

  static sign(secret: string, rawBody: Buffer | string): string {
    return 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
  }

  verifyAndNormalize(rawBody: Buffer, signatureHeader: string | undefined): NormalizedBillingEvent | null {
    if (!signatureHeader) return null;
    const expected = MockBillingProvider.sign(this.secret, rawBody);
    const a = Buffer.from(expected);
    const b = Buffer.from(signatureHeader);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const p = JSON.parse(rawBody.toString('utf8'));
      if (typeof p.eventId !== 'string' || !VALID_TYPES.has(p.type) || typeof p.tenantId !== 'string') return null;
      return {
        eventId: p.eventId,
        provider: this.name,
        type: p.type,
        tenantId: p.tenantId,
        planId: typeof p.planId === 'string' ? p.planId : undefined,
        subscriptionRef: typeof p.subscriptionRef === 'string' ? p.subscriptionRef : undefined,
        periodEnd: p.periodEnd ? new Date(p.periodEnd) : undefined,
        occurredAt: p.occurredAt ? new Date(p.occurredAt) : new Date(),
      };
    } catch {
      return null;
    }
  }
}

/**
 * Paystack (paystack.co) provider. Webhook authenticity: HMAC-SHA512 of the
 * exact raw request bytes with the merchant secret key, hex digest in the
 * x-paystack-signature header (https://paystack.com/docs/payments/webhooks/).
 * Event mapping covers the subscription lifecycle TenderAgent needs for the
 * R250/month plan; anything else is ignored (acked, not applied).
 * Field names verified against live test-mode webhook deliveries on
 * 2026-11-30 (charge.success, subscription.create, subscription.not_renew):
 * charge.success carries metadata.tenantId but no subscription_code, and
 * subscription-object events carry subscription_code + customer but no
 * metadata.tenantId.
 */
export class PaystackBillingProvider implements BillingProvider {
  name = 'paystack';
  signatureHeaderName = 'x-paystack-signature';
  constructor(
    private secret: string,
    private planCode: string,
    /** Expected subscription price in ZAR cents, checked on verification. */
    private expectedAmountCents?: number,
    /** Injectable for deterministic tests; defaults to global fetch. */
    private fetchImpl: typeof fetch = fetch,
    /**
     * Internal plan id our plan code stands for (e.g. 'standard_monthly').
     * Normalized events must carry the internal id: checkAccess looks plans
     * up by it and would deny a paying account holding the provider's code.
     */
    private internalPlanId?: string,
  ) {}

  static sign(secret: string, rawBody: Buffer | string): string {
    return createHmac('sha512', secret).update(rawBody).digest('hex');
  }

  verifyAndNormalize(rawBody: Buffer, signatureHeader: string | undefined): NormalizedBillingEvent | null {
    if (!signatureHeader) return null;
    const expected = PaystackBillingProvider.sign(this.secret, rawBody);
    const a = Buffer.from(expected);
    const b = Buffer.from(signatureHeader);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const p = JSON.parse(rawBody.toString('utf8'));
      const event: string = p.event;
      const d = p.data || {};
      // Tenant binding: checkout passes metadata.tenantId, but lifecycle
      // events on the subscription object may not carry it; those are bound
      // later via the stored subscription ref. An event with neither is
      // unattributable and rejected rather than guessed.
      const tenantId = d.metadata?.tenantId;
      const ref = d.subscription_code || d.subscription?.subscription_code || d.reference;
      if ((typeof tenantId !== 'string' || !tenantId) && typeof ref !== 'string') return null;
      // Only events for our subscription plan; one-time charges or other
      // products are not subscription lifecycle signals for us.
      const plan = d.plan?.plan_code || d.plan_code || d.subscription?.plan?.plan_code;
      // subscription.create carries NO proof of payment and is therefore never
      // an activation signal here: per Paystack's subscription docs the first
      // paid charge emits charge.success alongside it, and only a financially
      // validated charge.success may activate or renew. It still normalizes
      // to an ack-only event so the router can 200 it; returning null here
      // produced a 401, which made Paystack retry a no-op event ten times.
      if (event === 'subscription.create') {
        const createSeed = d.subscription_code ?? d.id ?? d.customer?.customer_code;
        if (createSeed === undefined || createSeed === null) return null;
        return {
          eventId: `${event}:${createSeed}`,
          provider: this.name,
          type: 'subscription.ignored',
          subscriptionRef: typeof ref === 'string' ? ref : undefined,
          customerEmail: typeof d.customer?.email === 'string' ? d.customer.email : undefined,
          customerCode: typeof d.customer?.customer_code === 'string' ? d.customer.customer_code : undefined,
          occurredAt: new Date(),
        };
      }
      const typeMap: Record<string, string> = {
        // Paystack's documented event names: subscription.not_renew is the
        // cancellation notice (access runs to period end); subscription.disable
        // is final deactivation.
        'charge.success': 'subscription.renewed',
        'invoice.payment_failed': 'subscription.payment_failed',
        'subscription.not_renew': 'subscription.cancellation_scheduled',
        'subscription.disable': 'subscription.cancelled',
      };
      const type = typeMap[event];
      if (!type) return null;
      if (event === 'charge.success') {
        if (plan && this.planCode && plan !== this.planCode) return null;
        // Financial validation: only a charge for the exact expected amount in
        // ZAR counts. Missing or mismatched figures are rejected, not guessed.
        if (this.expectedAmountCents === undefined || d.amount !== this.expectedAmountCents) return null;
        if (d.currency !== 'ZAR') return null;
      }
      const idSeed = d.id ?? d.subscription_code ?? d.reference ?? d.customer?.customer_code;
      if (idSeed === undefined || idSeed === null) return null;
      return {
        eventId: `${event}:${idSeed}`,
        provider: this.name,
        type: type as NormalizedBillingEvent['type'],
        tenantId: typeof tenantId === 'string' && tenantId ? tenantId : undefined,
        planId: plan && plan === this.planCode && this.internalPlanId ? this.internalPlanId : (typeof plan === 'string' ? plan : undefined),
        subscriptionRef: typeof ref === 'string' ? ref : undefined,
        customerEmail: typeof d.customer?.email === 'string' ? d.customer.email : undefined,
        customerCode: typeof d.customer?.customer_code === 'string' ? d.customer.customer_code : undefined,
        periodEnd: d.next_payment_date ? new Date(d.next_payment_date) : undefined,
        occurredAt: d.paid_at ? new Date(d.paid_at) : new Date(),
      };
    } catch {
      return null;
    }
  }
  /** Look up the customer's subscription code (GET /subscription?customer=).
   *  charge.success in test mode carries no subscription_code, so this fills
   *  the bound ref after activation; any failure returns null and the
   *  customer-email binding still covers later lifecycle events. */
  async fetchSubscriptionCode(customerCode: string): Promise<string | null> {
    try {
      const res = await this.fetchImpl(`https://api.paystack.co/subscription?customer=${encodeURIComponent(customerCode)}`, {
        headers: { Authorization: `Bearer ${this.secret}` },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.status || !Array.isArray(body?.data)) return null;
      const subs = body.data.filter((s: any) => typeof s?.subscription_code === 'string');
      const active = subs.find((s: any) => s.status === 'active' || s.status === 'non-renewing') || subs[0];
      return active ? active.subscription_code : null;
    } catch {
      return null;
    }
  }

  /** Start a hosted checkout for the configured plan. Called only from the
   *  config-gated /billing/subscribe route; the tenant binding travels in
   *  metadata so the webhook activates the right account. */
  async initializeTransaction(email: string, tenantId: string, userId: string, callbackUrl?: string): Promise<{ authorization_url: string; reference: string }> {
    const res = await this.fetchImpl('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        plan: this.planCode,
        metadata: { tenantId, userId },
        // Return the customer to the app after the hosted checkout; without
        // this Paystack falls back to the dashboard-set URL or none.
        ...(callbackUrl ? { callback_url: callbackUrl } : {}),
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.status || !body?.data?.authorization_url || !body?.data?.reference) {
      throw new Error(`paystack initialize failed: HTTP ${res.status}`);
    }
    return { authorization_url: body.data.authorization_url, reference: body.data.reference };
  }

  /**
   * Server-owned transaction status check (Paystack GET /transaction/verify).
   * READ-ONLY: never mutates entitlement - only the signed webhook activates
   * a plan. 'paid' requires an actual successful payment bound to THIS
   * tenant/user with the expected amount, currency and plan; anything else
   * (failed, abandoned, another customer's reference, forged return URL)
   * is 'unpaid'. Field names follow Paystack's verify API docs.
   */
  async verifyTransaction(reference: string, tenantId: string, userId: string): Promise<{ paid: boolean; reason: string }> {
    const res = await this.fetchImpl(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${this.secret}` },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.status || !body?.data) return { paid: false, reason: 'not_found' };
    const d = body.data;
    if (d.status !== 'success') return { paid: false, reason: 'unpaid' };
    if (d.metadata?.tenantId !== tenantId || d.metadata?.userId !== userId) return { paid: false, reason: 'tenant_mismatch' };
    if (this.expectedAmountCents !== undefined && d.amount !== this.expectedAmountCents) return { paid: false, reason: 'amount_mismatch' };
    if (d.currency !== 'ZAR') return { paid: false, reason: 'currency_mismatch' };
    const plan = d.plan || d.plan_object?.plan_code;
    if (this.planCode && plan !== this.planCode) return { paid: false, reason: 'plan_mismatch' };
    return { paid: true, reason: 'ok' };
  }
}

/**
 * Raw-body webhook router. Must be mounted BEFORE express.json() so HMAC
 * signatures are verified against the exact bytes the provider sent.
 */
export function createWebhookRouter(providers: BillingProvider[], repos: FoundationRepos): Router {
  const router = Router();
  router.post(
    '/:provider',
    raw({ type: '*/*' }),
    async (req, res) => {
      const provider = providers.find((p) => p.name === req.params.provider);
      if (!provider) {
        res.status(404).json({ success: false, error: 'unknown_provider' });
        return;
      }
      const signature = req.headers[provider.signatureHeaderName];
      let evt = provider.verifyAndNormalize(
        req.body as Buffer,
        Array.isArray(signature) ? signature[0] : signature,
      );
      if (!evt) {
        res.status(401).json({ success: false, error: 'invalid_signature_or_payload' });
        return;
      }
      if (evt.type === 'subscription.ignored') {
        // Verified but carrying no payment proof (e.g. subscription.create):
        // 200 so the provider stops retrying; nothing is applied or recorded.
        res.json({ success: true, applied: false, reason: 'ignored_no_payment_proof' });
        return;
      }
      // Tenant binding fallback: lifecycle events on the subscription object
      // may carry no metadata.tenantId; bind via the subscription ref stored
      // when the paid charge activated the entitlement.
      if (!evt.tenantId && evt.subscriptionRef) {
        try {
          const bound = await repos.entitlements.getByProviderRef(provider.name, evt.subscriptionRef);
          if (bound) evt = { ...evt, tenantId: bound.tenantId };
        } catch { /* fall through to the unbound ack */ }
      }
      // Second fallback: subscription-object events carry the customer email
      // the checkout itself supplied at initialize, verified by the webhook
      // signature - enough to bind the tenant that owns that account.
      if (!evt.tenantId && evt.customerEmail) {
        try {
          const u = await repos.users.getByEmail(evt.customerEmail.toLowerCase());
          if (u) evt = { ...evt, tenantId: u.tenantId };
        } catch { /* fall through to the unbound ack */ }
      }
      if (!evt.tenantId) {
        // Verified but unattributable (e.g. a subscription created before the
        // ref was stored). Ack so the provider stops retrying; applies nothing.
        res.json({ success: true, applied: false, reason: 'tenant_unbound' });
        return;
      }
      let result;
      try { result = await applyBillingEvent(repos, evt); }
      catch {
        if (!await repos.tenants.getById(evt.tenantId)) {
          res.json({ success: true, applied: false, reason: 'tenant_missing' }); return;
        }
        res.status(503).json({ success: false, error: 'billing_event_failed' }); return;
      }
      // A paid charge whose payload carried no subscription_code (Paystack
      // test mode) leaves the payment reference stored as the bound ref, and
      // later subscription-object events cannot bind by it. Fetch the SUB_
      // code once and store it as the ref; best-effort - the customer-email
      // binding above covers the events even when this lookup fails.
      if (result.applied && evt.type === 'subscription.renewed' && evt.customerCode
        && evt.subscriptionRef && !evt.subscriptionRef.startsWith('SUB_')
        && typeof provider.fetchSubscriptionCode === 'function') {
        try {
          const subCode = await provider.fetchSubscriptionCode(evt.customerCode);
          if (subCode && subCode !== evt.subscriptionRef) {
            await repos.entitlements.put({ ...result.entitlement, providerSubscriptionRef: subCode });
          }
        } catch { /* activation already applied; the alias is best-effort */ }
      }
      // Always 200 on a verified event - duplicates and stale events are safe,
      // and providers retry on non-2xx.
      res.json({ success: true, applied: result.applied, reason: result.reason });
    },
  );
  return router;
}

// ---------------------------------------------------------------------------
// Checkout initiation (config-gated). Only active when the operator has
// configured PAYSTACK_SECRET_KEY + PAYSTACK_PLAN_CODE; every other deployment
// fails closed with payments_not_configured before any provider call.
// ---------------------------------------------------------------------------

import type { FoundationConfig } from './config';
import { hashToken, SESSION_COOKIE, parseCookies } from './auth';

export function createBillingApiRouter(config: FoundationConfig, repos: FoundationRepos, fetchImpl?: typeof fetch): Router {
  const router = Router();

  // Server-owned payment status for the post-checkout return. Read-only:
  // confirms whether a real payment exists for THIS user; it never activates.
  router.get('/verify', async (req, res) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const session = token ? await repos.sessions.getByTokenHash(hashToken(token)) : null;
      if (!session || session.pendingMfa || session.expiresAt.getTime() <= Date.now()) {
        res.status(401).json({ success: false, error: 'authentication_required' });
        return;
      }
      const user = await repos.users.getById(session.userId);
      if (!user) {
        res.status(401).json({ success: false, error: 'authentication_required' });
        return;
      }
      if (!config.paystackSecretKey || !config.paystackPlanCode) {
        res.status(503).json({ success: false, error: 'payments_not_configured' });
        return;
      }
      const reference = typeof req.query.reference === 'string' ? req.query.reference : '';
      if (!reference) {
        res.status(400).json({ success: false, error: 'reference_required' });
        return;
      }
      const plan = config.plans.find((p) => p.id === 'standard_monthly');
      const provider = new PaystackBillingProvider(config.paystackSecretKey, config.paystackPlanCode, plan?.priceCentsZAR, fetchImpl);
      const result = await provider.verifyTransaction(reference, user.tenantId, user.id);
      res.json({ success: true, status: result.paid ? 'paid' : 'unpaid' });
    } catch {
      res.status(502).json({ success: false, error: 'verification_unavailable' });
    }
  });

  router.post('/subscribe', async (req, res) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const session = token ? await repos.sessions.getByTokenHash(hashToken(token)) : null;
      if (!session || session.pendingMfa || session.expiresAt.getTime() <= Date.now()) {
        res.status(401).json({ success: false, error: 'authentication_required' });
        return;
      }
      const user = await repos.users.getById(session.userId);
      if (!user) {
        res.status(401).json({ success: false, error: 'authentication_required' });
        return;
      }
      if (!config.paystackSecretKey || !config.paystackPlanCode) {
        res.status(503).json({ success: false, error: 'payments_not_configured' });
        return;
      }
      // Gate on the EFFECTIVE status (lazy expiry + campaign rules), not the
      // stored row: a lapsed or ended-comp account keeps raw status 'active'
      // but has no entitlement left, and must be able to convert to paid.
      const existing = await repos.entitlements.get(user.tenantId);
      const existingStatus = existing ? entitlementStatus(existing, config) : 'none';
      if (existingStatus === 'active' || existingStatus === 'past_due') {
        res.status(409).json({ success: false, error: 'already_subscribed' });
        return;
      }
      const provider = new PaystackBillingProvider(config.paystackSecretKey, config.paystackPlanCode, undefined, fetchImpl);
      const callbackUrl = config.publicOrigin ? `${config.publicOrigin}/?billing=return` : undefined;
      const checkout = await provider.initializeTransaction(user.email, user.tenantId, user.id, callbackUrl);
      res.json({ success: true, authorization_url: checkout.authorization_url, reference: checkout.reference });
    } catch (err: any) {
      res.status(502).json({ success: false, error: 'payments_init_failed' });
    }
  });
  return router;
}
