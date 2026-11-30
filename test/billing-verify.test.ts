import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup, signWebhook } from './helpers';

const CFG = { paystackSecretKey: 'sk_test_synthetic', paystackPlanCode: 'PLN_synthetic', authRateLimit: { maxAttempts: 500, windowMs: 60000 } } as const;

/** Builds a fetch stub returning the given Paystack verify response. */
function paystackFetch(body: object | null, httpStatus = 200): typeof fetch {
  return (async () => ({
    ok: httpStatus >= 200 && httpStatus < 300,
    status: httpStatus,
    json: async () => body,
  })) as unknown as typeof fetch;
}

function paidTx(tenantId: string, userId: string, overrides: Record<string, unknown> = {}) {
  return {
    status: true,
    data: {
      id: 4092815516,
      reference: 'TA-REF-VERIFY-1',
      status: 'success',
      amount: 25000,
      currency: 'ZAR',
      plan: 'PLN_synthetic',
      metadata: { tenantId, userId },
      ...overrides,
    },
  };
}

async function verify(baseUrl: string, cookie: string, reference: string) {
  const res = await fetch(`${baseUrl}/api/billing/verify?reference=${encodeURIComponent(reference)}`, { headers: { cookie } });
  return { status: res.status, body: await res.json().catch(() => null) };
}

test('verify: full-match successful payment reports paid but does NOT activate', async () => {
  let app: any;
  const signupHolder: { tenantId?: string; userId?: string } = {};
  // signup first without fetch stub to learn tenant/user ids, then restart? No:
  // the fetch stub only serves /verify calls; build it after signup via closure.
  const txBody = { current: null as any };
  const dynFetch = (async (url: any) => {
    if (String(url).includes('/transaction/verify')) {
      return { ok: true, status: 200, json: async () => txBody.current };
    }
    throw new Error('unexpected provider call: ' + url);
  }) as unknown as typeof fetch;

  app = await startTestApp(CFG, undefined, undefined, dynFetch);
  try {
    const { cookie, tenantId } = await signup(app.baseUrl, 'verify-paid@example.invalid');
    const userId = (await app.foundation.repos.users.getByTenantId?.(tenantId))?.id
      || (await app.foundation.repos.sessions.getByTokenHash((await import('../src/lib/server/auth')).hashToken(cookie.split('=')[1].split(';')[0])))?.userId;
    txBody.current = paidTx(tenantId, userId!);
    const res = await verify(app.baseUrl, cookie, 'TA-REF-VERIFY-1');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'paid');
    // Redirect/verification must never activate: entitlement untouched.
    const ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.ok(!ent || ent.status !== 'active');
  } finally { await stopTestApp(app); }
});

test('verify: forged/mismatched payments are unpaid and never activate', async () => {
  const txBody = { current: null as any };
  const dynFetch = (async (url: any) => ({
    ok: true, status: 200, json: async () => txBody.current,
  })) as unknown as typeof fetch;
  const app = await startTestApp(CFG, undefined, undefined, dynFetch);
  try {
    const { cookie, tenantId } = await signup(app.baseUrl, 'verify-forge@example.invalid');
    const cookieToken = cookie.split('=')[1].split(';')[0];
    const session = await app.foundation.repos.sessions.getByTokenHash((await import('../src/lib/server/auth')).hashToken(cookieToken));
    const userId = session!.userId;

    const cases: Array<[string, any]> = [
      ['another tenant (forged return URL with someone else reference)', paidTx('tenant-other', userId)],
      ['another user', paidTx(tenantId, 'user-other')],
      ['wrong amount', paidTx(tenantId, userId, { amount: 100 })],
      ['wrong currency', paidTx(tenantId, userId, { currency: 'USD' })],
      ['wrong plan', paidTx(tenantId, userId, { plan: 'PLN_other' })],
      ['failed payment', paidTx(tenantId, userId, { status: 'failed' })],
      ['abandoned checkout', paidTx(tenantId, userId, { status: 'abandoned' })],
    ];
    for (const [label, body] of cases) {
      txBody.current = body;
      const res = await verify(app.baseUrl, cookie, 'TA-REF-VERIFY-1');
      assert.equal(res.status, 200, label);
      assert.equal(res.body.status, 'unpaid', label);
    }
    // Transaction not found at the provider.
    txBody.current = { status: false, message: 'Transaction not found' };
    const nf = await verify(app.baseUrl, cookie, 'TA-REF-DOES-NOT-EXIST');
    assert.equal(nf.body.status, 'unpaid');
    // Nothing activated along the way.
    const ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.ok(!ent || ent.status !== 'active');
  } finally { await stopTestApp(app); }
});

test('verify: transport failure is 502, missing reference 400, anonymous 401, unconfigured 503', async () => {
  const boomFetch = (async () => { throw new Error('network down'); }) as unknown as typeof fetch;
  const app = await startTestApp(CFG, undefined, undefined, boomFetch);
  try {
    const { cookie } = await signup(app.baseUrl, 'verify-err@example.invalid');
    const r502 = await verify(app.baseUrl, cookie, 'TA-REF-X');
    assert.equal(r502.status, 502);
    assert.equal(r502.body.error, 'verification_unavailable');
    const r400 = await fetch(`${app.baseUrl}/api/billing/verify`, { headers: { cookie } });
    assert.equal(r400.status, 400);
    const anon = await fetch(`${app.baseUrl}/api/billing/verify?reference=TA-REF-X`);
    assert.equal(anon.status, 401);
  } finally { await stopTestApp(app); }

  const noCfg = await startTestApp({ authRateLimit: { maxAttempts: 500, windowMs: 60000 } });
  try {
    const { cookie } = await signup(noCfg.baseUrl, 'verify-nocfg@example.invalid');
    const r = await verify(noCfg.baseUrl, cookie, 'TA-REF-X');
    assert.equal(r.status, 503);
    assert.equal(r.body.error, 'payments_not_configured');
  } finally { await stopTestApp(noCfg); }
});

test('webhook: duplicate and out-of-order events stay consistent', async () => {
  const app = await startTestApp({ authRateLimit: { maxAttempts: 500, windowMs: 60000 } });
  try {
    const { tenantId } = await signup(app.baseUrl, 'hook-order@example.invalid');
    const post = async (payload: object) => {
      const { body, signature } = signWebhook(payload);
      const res = await fetch(`${app.baseUrl}/api/billing/webhook/mock`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-billing-signature': signature }, body,
      });
      return res.json();
    };
    const activated = { eventId: 'evt-2', type: 'subscription.activated', tenantId, planId: 'standard_monthly', subscriptionRef: 'SUB_x', periodEnd: new Date(Date.now() + 30 * 864e5).toISOString(), occurredAt: new Date().toISOString() };

    // Out of order: renewal arrives BEFORE activation. It is a real paid
    // signal, so it activates; the older activation arriving later must not
    // regress or double-apply.
    const renewed = { eventId: 'evt-1', type: 'subscription.renewed', tenantId, occurredAt: new Date(Date.now() + 1000).toISOString() };
    const r1 = await post(renewed);
    assert.equal(r1.applied, true);
    let ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent!.status, 'active');

    // Duplicate delivery of the same renewal: recorded but not re-applied.
    const r2 = await post(renewed);
    assert.equal(r2.applied, false);
    assert.equal(r2.reason, 'duplicate');

    // Stale activation (older than the recorded state) never moves state back.
    const stale = { ...activated, eventId: 'evt-0', occurredAt: new Date(Date.now() - 60000).toISOString() };
    const r3 = await post(stale);
    assert.equal(r3.applied, false);
    assert.equal(r3.reason, 'stale');
    ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent!.status, 'active');
  } finally { await stopTestApp(app); }
});

test('existing active subscription: forged return verify stays unpaid and entitlement untouched', async () => {
  const notFoundFetch = paystackFetch({ status: false, message: 'Transaction not found' });
  const app = await startTestApp(CFG, undefined, undefined, notFoundFetch);
  try {
    const { cookie, tenantId } = await signup(app.baseUrl, 'verify-active@example.invalid');
    const now = new Date();
    await app.foundation.repos.entitlements.put({ tenantId, planId: 'standard_monthly', status: 'active', currentPeriodEnd: new Date(now.getTime() + 30 * 864e5), cancelAtPeriodEnd: false, providerName: 'paystack', providerSubscriptionRef: 'SUB_existing', refundedAt: null, lastEventAt: now, lastEventId: 'synthetic:1', updatedAt: now });
    const r = await verify(app.baseUrl, cookie, 'FORGED-REF');
    assert.equal(r.body.status, 'unpaid');
    const ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent!.status, 'active');
    assert.equal(ent!.providerSubscriptionRef, 'SUB_existing');
    // And a fresh checkout attempt is refused.
    const sub = await fetch(`${app.baseUrl}/api/billing/subscribe`, { method: 'POST', headers: { cookie } });
    assert.equal(sub.status, 409);
  } finally { await stopTestApp(app); }
});

test('paymentsAvailable: /api/account reflects server config honestly', async () => {
  const cfg = await startTestApp(CFG, undefined, undefined, paystackFetch(null, 500));
  try {
    const { cookie } = await signup(cfg.baseUrl, 'pa-on@example.invalid');
    const r = await fetch(`${cfg.baseUrl}/api/account`, { headers: { cookie } });
    const d = await r.json();
    assert.equal(d.account.paymentsAvailable, true);
  } finally { await stopTestApp(cfg); }

  const noCfg = await startTestApp({ authRateLimit: { maxAttempts: 500, windowMs: 60000 } });
  try {
    const { cookie } = await signup(noCfg.baseUrl, 'pa-off@example.invalid');
    const r = await fetch(`${noCfg.baseUrl}/api/account`, { headers: { cookie } });
    const d = await r.json();
    assert.equal(d.account.paymentsAvailable, false);
  } finally { await stopTestApp(noCfg); }
});

test('webhook HTTP (paystack): subscription.create alone cannot activate; only a financially valid charge.success does', async () => {
  const { PaystackBillingProvider } = await import('../src/lib/server/billing');
  const SECRET = 'sk_test_synthetic';
  const provider = new PaystackBillingProvider(SECRET, 'PLN_synthetic', 25000);
  const app = await startTestApp(CFG, undefined, undefined, undefined, [provider]);
  try {
    const { tenantId } = await signup(app.baseUrl, 'hook-ps@example.invalid');
    const post = async (payload: object) => {
      const body = JSON.stringify(payload);
      const res = await fetch(`${app.baseUrl}/api/billing/webhook/paystack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-paystack-signature': PaystackBillingProvider.sign(SECRET, body) },
        body,
      });
      return res.json();
    };
    // 1. subscription.create alone: acked-or-rejected but never applied, no activation.
    await post({ event: 'subscription.create', data: { subscription_code: 'SUB_hook', metadata: { tenantId } } });
    let ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.ok(!ent || ent.status !== 'active', 'subscription.create must not activate');

    // 2. charge.success with wrong amount: rejected, still no activation.
    const wrongAmount = await post({ event: 'charge.success', data: { id: 111, amount: 100, currency: 'ZAR', plan: { plan_code: 'PLN_synthetic' }, subscription_code: 'SUB_hook', metadata: { tenantId } } });
    assert.notEqual(wrongAmount.applied, true);
    ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.ok(!ent || ent.status !== 'active', 'wrong-amount charge must not activate');

    // 3. Full-match charge.success: activates.
    const ok = await post({ event: 'charge.success', data: { id: 112, amount: 25000, currency: 'ZAR', plan: { plan_code: 'PLN_synthetic' }, subscription_code: 'SUB_hook', metadata: { tenantId }, paid_at: new Date().toISOString() } });
    assert.equal(ok.applied, true);
    ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent!.status, 'active');

    // 4. Forged signature: 401, nothing changes.
    const body = JSON.stringify({ event: 'charge.success', data: { id: 113, amount: 25000, currency: 'ZAR', plan: { plan_code: 'PLN_synthetic' }, subscription_code: 'SUB_hook', metadata: { tenantId } } });
    const forged = await fetch(`${app.baseUrl}/api/billing/webhook/paystack`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-paystack-signature': PaystackBillingProvider.sign('wrong-secret', body) }, body,
    });
    assert.equal(forged.status, 401);
  } finally { await stopTestApp(app); }
});

test('webhook HTTP (paystack): first paid charge activates a usable Standard plan (plan/provider carried on renewed)', async () => {
  const { PaystackBillingProvider } = await import('../src/lib/server/billing');
  const SECRET = 'sk_test_synthetic';
  const provider = new PaystackBillingProvider(SECRET, 'PLN_synthetic', 25000, fetch, 'standard_monthly');
  const app = await startTestApp(CFG, undefined, undefined, undefined, [provider]);
  try {
    const { tenantId, cookie } = await signup(app.baseUrl, 'first-charge@example.invalid');
    const body = JSON.stringify({
      event: 'charge.success',
      data: {
        id: 900,
        amount: 25000,
        currency: 'ZAR',
        plan: { plan_code: 'PLN_synthetic' },
        subscription_code: 'SUB_first',
        metadata: { tenantId },
        paid_at: new Date().toISOString(),
        next_payment_date: new Date(Date.now() + 30 * 864e5).toISOString(),
      },
    });
    const res = await fetch(`${app.baseUrl}/api/billing/webhook/paystack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-paystack-signature': PaystackBillingProvider.sign(SECRET, body) },
      body,
    });
    assert.equal((await res.json()).applied, true);
    const ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent!.status, 'active');
    assert.equal(ent!.planId, 'standard_monthly');
    assert.equal(ent!.providerName, 'paystack');
    assert.equal(ent!.providerSubscriptionRef, 'SUB_first');
    // The paying account is usable from the first charge: its own plan's
    // allowances, not the freemium baseline.
    const acctRes = await fetch(`${app.baseUrl}/api/account`, { headers: { cookie } });
    const acct = (await acctRes.json()).account;
    assert.equal(acct.entitlement.effectiveStatus, 'active');
    assert.deepEqual(acct.allowances, { includedAnalyses: 60, includedSerpapiLookups: 30 });
    assert.equal(acct.freemium, null);
  } finally { await stopTestApp(app); }
});

test('subscribe gate uses effective status: lapsed paid and ended-comp accounts convert, in-grace past_due still 409', async () => {
  const initFetch = paystackFetch({ status: true, data: { authorization_url: 'https://checkout.example/pay', reference: 'TA-REF-INIT' } });
  const app = await startTestApp(CFG, undefined, undefined, initFetch);
  try {
    const now = Date.now();
    const seedAndSubscribe = async (email: string, ent: Record<string, unknown>) => {
      const { cookie, tenantId } = await signup(app.baseUrl, email);
      const t = new Date();
      await app.foundation.repos.entitlements.put({
        tenantId,
        planId: 'standard_monthly',
        status: 'active',
        currentPeriodEnd: new Date(now + 30 * 864e5),
        cancelAtPeriodEnd: false,
        providerName: 'paystack',
        providerSubscriptionRef: 'SUB_seed',
        refundedAt: null,
        lastEventAt: t,
        lastEventId: 'seed:1',
        updatedAt: t,
        ...ent,
      } as never);
      return fetch(`${app.baseUrl}/api/billing/subscribe`, { method: 'POST', headers: { cookie } });
    };
    // Lapsed paid (cancel-at-period-end reached): may subscribe again.
    const lapsed = await seedAndSubscribe('lapsed@example.invalid', { currentPeriodEnd: new Date(now - 10 * 864e5), cancelAtPeriodEnd: true });
    assert.equal(lapsed.status, 200);
    assert.equal((await lapsed.json()).authorization_url, 'https://checkout.example/pay');
    // Ended operator comp (raw row still 'active'): must convert to paid.
    const comp = await seedAndSubscribe('comp@example.invalid', { planId: 'test_cohort', providerName: 'operator_comp', providerSubscriptionRef: null, currentPeriodEnd: new Date(now - 864e5), cancelAtPeriodEnd: true });
    assert.equal(comp.status, 200);
    assert.equal((await comp.json()).authorization_url, 'https://checkout.example/pay');
    // In-grace past_due: still blocked from a second checkout.
    const grace = await seedAndSubscribe('grace@example.invalid', { status: 'past_due', currentPeriodEnd: new Date(now - 864e5) });
    assert.equal(grace.status, 409);
    assert.equal((await grace.json()).error, 'already_subscribed');
  } finally { await stopTestApp(app); }
});

test('webhook HTTP (paystack): subscription.not_renew schedules cancellation, subscription.disable cancels', async () => {
  const { PaystackBillingProvider } = await import('../src/lib/server/billing');
  const SECRET = 'sk_test_synthetic';
  const provider = new PaystackBillingProvider(SECRET, 'PLN_synthetic', 25000, fetch, 'standard_monthly');
  const app = await startTestApp(CFG, undefined, undefined, undefined, [provider]);
  try {
    const { tenantId } = await signup(app.baseUrl, 'cancel-flow@example.invalid');
    const post = async (payload: object) => {
      const body = JSON.stringify(payload);
      const res = await fetch(`${app.baseUrl}/api/billing/webhook/paystack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-paystack-signature': PaystackBillingProvider.sign(SECRET, body) },
        body,
      });
      return res.json();
    };
    // Activate via first paid charge.
    const charge = await post({ event: 'charge.success', data: { id: 950, amount: 25000, currency: 'ZAR', plan: { plan_code: 'PLN_synthetic' }, subscription_code: 'SUB_cancel', metadata: { tenantId }, paid_at: new Date().toISOString(), next_payment_date: new Date(Date.now() + 30 * 864e5).toISOString() } });
    assert.equal(charge.applied, true);
    // Cancellation notice (Paystack's documented name: subscription.not_renew):
    // access runs to period end.
    const notRenew = await post({ event: 'subscription.not_renew', data: { subscription_code: 'SUB_cancel', metadata: { tenantId }, status: 'active' } });
    assert.equal(notRenew.applied, true);
    let ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent!.status, 'active');
    assert.equal(ent!.cancelAtPeriodEnd, true);
    // Final deactivation cancels outright.
    const disable = await post({ event: 'subscription.disable', data: { subscription_code: 'SUB_cancel', metadata: { tenantId }, status: 'complete' } });
    assert.equal(disable.applied, true);
    ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent!.status, 'cancelled');
  } finally { await stopTestApp(app); }
});

test('webhook HTTP (paystack): lifecycle events without tenant metadata bind via stored subscription ref', async () => {
  const { PaystackBillingProvider } = await import('../src/lib/server/billing');
  const SECRET = 'sk_test_synthetic';
  const provider = new PaystackBillingProvider(SECRET, 'PLN_synthetic', 25000, fetch, 'standard_monthly');
  const app = await startTestApp(CFG, undefined, undefined, undefined, [provider]);
  try {
    const { tenantId } = await signup(app.baseUrl, 'ref-bind@example.invalid');
    const post = async (payload: object) => {
      const body = JSON.stringify(payload);
      const res = await fetch(`${app.baseUrl}/api/billing/webhook/paystack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-paystack-signature': PaystackBillingProvider.sign(SECRET, body) },
        body,
      });
      return res.json();
    };
    // Activate via first paid charge (carries metadata.tenantId), which stores
    // the subscription ref on the entitlement.
    const charge = await post({ event: 'charge.success', data: { id: 970, amount: 25000, currency: 'ZAR', plan: { plan_code: 'PLN_synthetic' }, subscription_code: 'SUB_noref', metadata: { tenantId }, paid_at: new Date().toISOString(), next_payment_date: new Date(Date.now() + 30 * 864e5).toISOString() } });
    assert.equal(charge.applied, true);
    // Paystack's subscription lifecycle payloads may lack metadata: bind via ref.
    const notRenew = await post({ event: 'subscription.not_renew', data: { subscription_code: 'SUB_noref', status: 'active' } });
    assert.equal(notRenew.applied, true);
    let ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent!.status, 'active');
    assert.equal(ent!.cancelAtPeriodEnd, true);
    const disable = await post({ event: 'subscription.disable', data: { subscription_code: 'SUB_noref', status: 'complete' } });
    assert.equal(disable.applied, true);
    ent = await app.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent!.status, 'cancelled');
    // Unknown ref: acked, applied nothing, never retried into a poison loop.
    const unknown = await post({ event: 'subscription.disable', data: { subscription_code: 'SUB_unknown', status: 'complete' } });
    assert.equal(unknown.applied, false);
    assert.equal(unknown.reason, 'tenant_unbound');
  } finally { await stopTestApp(app); }
});
