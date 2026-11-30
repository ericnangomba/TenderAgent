/**
 * Webhook tenant-binding integration tests against a real app instance.
 * Payload shapes replay the exact test-mode deliveries observed via
 * Paystack's webhook events API on 2026-11-30 (subscription.not_renew event
 * 6b0d7f3988d2b68f90acc803: subscription_code + customer, no metadata).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup } from './helpers';
import { PaystackBillingProvider } from '../src/lib/server/billing';

const SECRET = 'sk_test_synthetic_binding';
const PLAN = 'PLN_synthetic';
const AMOUNT = 25000; // standard_monthly priceCentsZAR in the default config

function provider(fetchImpl?: typeof fetch) {
  const offline = (async () => { throw new Error('offline test'); }) as typeof fetch;
  return new PaystackBillingProvider(SECRET, PLAN, AMOUNT, fetchImpl ?? offline, 'standard_monthly');
}

async function postWebhook(baseUrl: string, payload: object) {
  const body = JSON.stringify(payload);
  const sig = PaystackBillingProvider.sign(SECRET, body);
  const res = await fetch(`${baseUrl}/api/billing/webhook/paystack`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-paystack-signature': sig },
    body,
  });
  return { status: res.status, json: await res.json() };
}

function activeEntitlement(tenantId: string, ref: string) {
  const now = new Date();
  return {
    tenantId,
    planId: 'standard_monthly',
    status: 'active' as const,
    currentPeriodEnd: new Date(now.getTime() + 30 * 864e5),
    cancelAtPeriodEnd: false,
    providerName: 'paystack',
    providerSubscriptionRef: ref,
    refundedAt: null,
    lastEventAt: now,
    lastEventId: 'charge.success:seed',
    updatedAt: now,
  };
}

/** subscription.not_renew payload, exact test-mode shape (no metadata). */
function notRenewPayload(email: string, subCode: string, rowId: number) {
  return {
    event: 'subscription.not_renew',
    data: {
      id: rowId,
      domain: 'test',
      status: 'non-renewing',
      subscription_code: subCode,
      email_token: 'synthetic',
      amount: AMOUNT,
      cron_expression: '0 0 1 * *',
      next_payment_date: '2026-12-31T13:42:16.000Z',
      open_invoice: null,
      createdAt: '2026-11-30T13:42:16.000Z',
      integration: 2133044,
      plan: { id: 4583859, plan_code: PLAN, name: 'TenderAgent Standard', amount: AMOUNT, interval: 'monthly', currency: 'ZAR' },
      authorization: { authorization_code: 'AUTH_synth', bin: '408408', last4: '4081', channel: 'card', card_type: 'visa ', bank: 'TEST BANK' },
      customer: { id: 421394863, customer_code: `CUS_${subCode.slice(4)}`, email, first_name: null, last_name: null },
      invoice_limit: 0,
      split_code: null,
      most_recent_invoice: null,
    },
  };
}

test('binding: not_renew with NO metadata binds via customer email when only the payment ref is stored', async () => {
  // The 2026-11-30 production miss: test-mode charge.success stored the
  // payment reference, so a cancel could not bind by ref and no-oped.
  const t = await startTestApp({}, undefined, undefined, undefined, [provider()]);
  try {
    const { tenantId } = await signup(t.baseUrl, 'bind-a@example.invalid');
    await t.foundation.repos.entitlements.put(activeEntitlement(tenantId, 'T-payment-ref-only'));
    const { status, json } = await postWebhook(t.baseUrl, notRenewPayload('bind-a@example.invalid', 'SUB_replay_a', 1491701));
    assert.equal(status, 200);
    assert.equal(json.applied, true);
    const ent = await t.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent?.cancelAtPeriodEnd, true);
    assert.equal(ent?.status, 'active'); // access runs to the paid-up period end
  } finally { await stopTestApp(t); }
});

test('binding: not_renew binds via the stored SUB_ ref even when the email is unknown', async () => {
  const t = await startTestApp({}, undefined, undefined, undefined, [provider()]);
  try {
    const { tenantId } = await signup(t.baseUrl, 'bind-b@example.invalid');
    await t.foundation.repos.entitlements.put(activeEntitlement(tenantId, 'SUB_replay_b'));
    const { status, json } = await postWebhook(t.baseUrl, notRenewPayload('nobody@example.invalid', 'SUB_replay_b', 1491702));
    assert.equal(status, 200);
    assert.equal(json.applied, true);
    const ent = await t.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent?.cancelAtPeriodEnd, true);
  } finally { await stopTestApp(t); }
});

test('binding: no metadata, unknown ref and unknown email stays tenant_unbound', async () => {
  const t = await startTestApp({}, undefined, undefined, undefined, [provider()]);
  try {
    await signup(t.baseUrl, 'bind-c@example.invalid');
    const { status, json } = await postWebhook(t.baseUrl, notRenewPayload('stranger@example.invalid', 'SUB_unknown', 1491703));
    assert.equal(status, 200);
    assert.equal(json.applied, false);
    assert.equal(json.reason, 'tenant_unbound');
  } finally { await stopTestApp(t); }
});

test('webhook: subscription.create is acked 200 and applies nothing', async () => {
  const t = await startTestApp({}, undefined, undefined, undefined, [provider()]);
  try {
    const { tenantId } = await signup(t.baseUrl, 'bind-d@example.invalid');
    await t.foundation.repos.entitlements.put(activeEntitlement(tenantId, 'SUB_replay_d'));
    const payload = {
      event: 'subscription.create',
      data: {
        id: 1491704,
        subscription_code: 'SUB_replay_d',
        customer: { customer_code: 'CUS_replay_d', email: 'bind-d@example.invalid' },
        plan: { plan_code: PLAN },
        next_payment_date: '2027-01-01T00:00:00.000Z',
      },
    };
    const { status, json } = await postWebhook(t.baseUrl, payload);
    assert.equal(status, 200);
    assert.equal(json.applied, false);
    assert.equal(json.reason, 'ignored_no_payment_proof');
    const ent = await t.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent?.cancelAtPeriodEnd, false);
    assert.equal(ent?.lastEventId, 'charge.success:seed'); // untouched, nothing recorded
  } finally { await stopTestApp(t); }
});

test('webhook: first charge.success without subscription_code activates AND stores the fetched SUB_ code', async () => {
  const stubFetch = (async (url: any) => {
    assert.ok(String(url).includes('/subscription?customer=CUS_bind_e'), `unexpected fetch ${url}`);
    return new Response(JSON.stringify({ status: true, data: [{ subscription_code: 'SUB_fetched_e', status: 'active' }] }), { status: 200 });
  }) as typeof fetch;
  const t = await startTestApp({}, undefined, undefined, undefined, [provider(stubFetch)]);
  try {
    const { tenantId, userId } = await signup(t.baseUrl, 'bind-e@example.invalid');
    const chargePayload = {
      event: 'charge.success',
      data: {
        id: 6814667099,
        reference: 'T-ref-e',
        amount: AMOUNT,
        currency: 'ZAR',
        paid_at: '2026-11-30T13:55:00.000Z',
        metadata: { tenantId, userId },
        plan: { plan_code: PLAN },
        customer: { customer_code: 'CUS_bind_e', email: 'bind-e@example.invalid' },
      },
    };
    const { status, json } = await postWebhook(t.baseUrl, chargePayload);
    assert.equal(status, 200);
    assert.equal(json.applied, true);
    const ent = await t.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent?.status, 'active');
    assert.equal(ent?.planId, 'standard_monthly');
    assert.equal(ent?.providerSubscriptionRef, 'SUB_fetched_e'); // SUB_ code, not the payment reference
  } finally { await stopTestApp(t); }
});

test('webhook: activation still succeeds when the SUB_ lookup fails (email binding covers later events)', async () => {
  const t = await startTestApp({}, undefined, undefined, undefined, [provider()]); // offline fetch
  try {
    const { tenantId, userId } = await signup(t.baseUrl, 'bind-f@example.invalid');
    const chargePayload = {
      event: 'charge.success',
      data: {
        id: 6814667100,
        reference: 'T-ref-f',
        amount: AMOUNT,
        currency: 'ZAR',
        paid_at: '2026-11-30T13:56:00.000Z',
        metadata: { tenantId, userId },
        plan: { plan_code: PLAN },
        customer: { customer_code: 'CUS_bind_f', email: 'bind-f@example.invalid' },
      },
    };
    const { status, json } = await postWebhook(t.baseUrl, chargePayload);
    assert.equal(status, 200);
    assert.equal(json.applied, true);
    const ent = await t.foundation.repos.entitlements.get(tenantId);
    assert.equal(ent?.status, 'active');
    assert.equal(ent?.providerSubscriptionRef, 'T-ref-f'); // payment ref kept; email binding is the fallback
  } finally { await stopTestApp(t); }
});
