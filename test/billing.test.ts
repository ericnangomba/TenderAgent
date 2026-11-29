import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup } from './helpers';
test('checkout init: POST /billing/subscribe fails closed without Paystack config, 401 unauthenticated, 409 when active', async () => {
  // No Paystack config -> 503 before any provider call.
  const noCfg = await startTestApp({ authRateLimit: { maxAttempts: 500, windowMs: 60000 } });
  try {
    const { cookie } = await signup(noCfg.baseUrl, 'sub-nocfg@example.invalid');
    const res = await fetch(`${noCfg.baseUrl}/api/billing/subscribe`, { method: 'POST', headers: { cookie } });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, 'payments_not_configured');
    const anon = await fetch(`${noCfg.baseUrl}/api/billing/subscribe`, { method: 'POST' });
    assert.equal(anon.status, 401);
  } finally { await stopTestApp(noCfg); }

  // Configured but already active -> 409, no network call.
  const cfg = await startTestApp({ paystackSecretKey: 'sk_test_synthetic', paystackPlanCode: 'PLN_synthetic', authRateLimit: { maxAttempts: 500, windowMs: 60000 } });
  try {
    const { cookie, tenantId } = await signup(cfg.baseUrl, 'sub-active@example.invalid');
    const now = new Date();
    await cfg.foundation.repos.entitlements.put({ tenantId, planId: 'PLN_synthetic', status: 'active', currentPeriodEnd: new Date(now.getTime() + 30 * 864e5), cancelAtPeriodEnd: false, providerName: 'paystack', providerSubscriptionRef: 'SUB_synthetic', refundedAt: null, lastEventAt: now, lastEventId: 'synthetic:1', updatedAt: now });
    const res = await fetch(`${cfg.baseUrl}/api/billing/subscribe`, { method: 'POST', headers: { cookie } });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error, 'already_subscribed');
  } finally { await stopTestApp(cfg); }
});

test('checkout init: configured app exposes paymentsAvailable and initializes with callback_url', async () => {
  const ORIGIN = 'https://tenderagent1.netlify.app';
  const noCfg = await startTestApp({ authRateLimit: { maxAttempts: 500, windowMs: 60000 } });
  try {
    const { cookie } = await signup(noCfg.baseUrl, 'payavail-off@example.invalid');
    const res = await fetch(`${noCfg.baseUrl}/api/account`, { headers: { cookie } });
    assert.equal((await res.json()).account.paymentsAvailable, false);
  } finally { await stopTestApp(noCfg); }

  const cfg = await startTestApp({ paystackSecretKey: 'sk_test_synthetic', paystackPlanCode: 'PLN_synthetic', publicOrigin: ORIGIN, authRateLimit: { maxAttempts: 500, windowMs: 60000 } });
  try {
    const { cookie } = await signup(cfg.baseUrl, 'payavail-on@example.invalid');
    const acct = await fetch(`${cfg.baseUrl}/api/account`, { headers: { cookie } });
    assert.equal((await acct.json()).account.paymentsAvailable, true);

    const realFetch = globalThis.fetch;
    let seenBody: any = null;
    globalThis.fetch = (async (url: any, init: any) => {
      if (String(url).includes('api.paystack.co')) {
        seenBody = JSON.parse(init.body);
        return new Response(JSON.stringify({ status: true, data: { authorization_url: 'https://checkout.paystack.com/synthetic', reference: 'ref_synthetic' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return realFetch(url, init);
    }) as any;
    try {
      const res = await fetch(`${cfg.baseUrl}/api/billing/subscribe`, { method: 'POST', headers: { cookie } });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.authorization_url, 'https://checkout.paystack.com/synthetic');
      assert.equal(seenBody.plan, 'PLN_synthetic');
      assert.equal(seenBody.callback_url, `${ORIGIN}/?subscribed=1`);
      assert.equal(typeof seenBody.metadata.tenantId, 'string');
    } finally { globalThis.fetch = realFetch; }
  } finally { await stopTestApp(cfg); }
});
