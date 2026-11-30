import test from 'node:test';
import assert from 'node:assert/strict';
import { PaystackBillingProvider } from '../src/lib/server/billing';

const SECRET = 'synthetic-paystack-secret-for-tests-only';
const PLAN = 'PLN_synthetic_r250_monthly';
const provider = new PaystackBillingProvider(SECRET, PLAN, 25000);

function signed(payload: object, secret = SECRET) {
  const body = Buffer.from(JSON.stringify(payload));
  return { body, sig: PaystackBillingProvider.sign(secret, body) };
}

const charge = {
  event: 'charge.success',
  data: {
    id: 4092815516,
    reference: 'TA-REF-001',
    amount: 25000,
    currency: 'ZAR',
    paid_at: '2026-11-27T10:00:00.000Z',
    metadata: { tenantId: 'tenant-synthetic-1' },
    plan: { plan_code: PLAN },
    subscription_code: 'SUB_synth123',
    customer: { customer_code: 'CUS_synth' },
  },
};

test('paystack: valid charge.success for our plan maps to subscription.renewed', () => {
  const { body, sig } = signed(charge);
  const evt = provider.verifyAndNormalize(body, sig);
  assert.ok(evt);
  assert.equal(evt.provider, 'paystack');
  assert.equal(evt.type, 'subscription.renewed');
  assert.equal(evt.tenantId, 'tenant-synthetic-1');
  assert.equal(evt.planId, PLAN);
  assert.equal(evt.subscriptionRef, 'SUB_synth123');
  assert.equal(evt.eventId, 'charge.success:4092815516');
  assert.deepEqual(evt.occurredAt, new Date('2026-11-27T10:00:00.000Z'));
});

test('paystack: rejects a tampered body and a wrong secret', () => {
  const { body, sig } = signed(charge);
  const tampered = Buffer.from(JSON.stringify({ ...charge, data: { ...charge.data, metadata: { tenantId: 'tenant-other' } } }));
  assert.equal(provider.verifyAndNormalize(tampered, sig), null);
  const wrongSecret = PaystackBillingProvider.sign('some-other-secret', body);
  assert.equal(provider.verifyAndNormalize(body, wrongSecret), null);
  assert.equal(provider.verifyAndNormalize(body, undefined), null);
});

test('paystack: subscription.create normalizes to an ack-only ignored event, NEVER an activation signal', () => {
  // Real test-mode shape (2026-11-30): no metadata, carries subscription_code
  // and customer. It proves no payment, so it must ack (200) without applying;
  // returning null used to produce a 401 and ten pointless Paystack retries.
  const payload = { event: 'subscription.create', data: { subscription_code: 'SUB_synth123', customer: { customer_code: 'CUS_synth', email: 'payer@example.invalid' }, next_payment_date: '2026-12-27T00:00:00.000Z' } };
  const { body, sig } = signed(payload);
  const evt = provider.verifyAndNormalize(body, sig);
  assert.ok(evt);
  assert.equal(evt.type, 'subscription.ignored');
  assert.equal(evt.eventId, 'subscription.create:SUB_synth123');
});

test('paystack: test-mode charge.success without subscription_code falls back to the payment reference and carries customer fields', () => {
  // Exact field layout observed live on 2026-11-30 (transaction 6814666109).
  const testModeCharge = {
    event: 'charge.success',
    data: {
      id: 6814666109,
      reference: 'T358475686549590',
      amount: 25000,
      currency: 'ZAR',
      paid_at: '2026-11-30T13:42:03.000Z',
      metadata: { tenantId: 'tenant-x', userId: 'user-x' },
      plan: { plan_code: PLAN },
      customer: { customer_code: 'CUS_jvct3tgmm0cupxm', email: 'payer@example.invalid' },
    },
  };
  const { body, sig } = signed(testModeCharge);
  const evt = provider.verifyAndNormalize(body, sig);
  assert.ok(evt);
  assert.equal(evt.type, 'subscription.renewed');
  assert.equal(evt.subscriptionRef, 'T358475686549590');
  assert.equal(evt.customerCode, 'CUS_jvct3tgmm0cupxm');
  assert.equal(evt.customerEmail, 'payer@example.invalid');
});

test('paystack: fetchSubscriptionCode prefers an active subscription and returns null on failure', async () => {
  const okFetch = (async () => new Response(JSON.stringify({
    status: true,
    data: [
      { subscription_code: 'SUB_cancelled', status: 'cancelled' },
      { subscription_code: 'SUB_active', status: 'active' },
    ],
  }), { status: 200 })) as typeof fetch;
  const p = new PaystackBillingProvider(SECRET, PLAN, 25000, okFetch);
  assert.equal(await p.fetchSubscriptionCode('CUS_x'), 'SUB_active');
  const badFetch = (async () => new Response('nope', { status: 500 })) as typeof fetch;
  const p2 = new PaystackBillingProvider(SECRET, PLAN, 25000, badFetch);
  assert.equal(await p2.fetchSubscriptionCode('CUS_x'), null);
  const throwFetch = (async () => { throw new Error('offline'); }) as typeof fetch;
  const p3 = new PaystackBillingProvider(SECRET, PLAN, 25000, throwFetch);
  assert.equal(await p3.fetchSubscriptionCode('CUS_x'), null);
});

test('paystack: lifecycle event mapping (failed, not_renew, disable)', () => {
  const cases: Array<[string, string]> = [
    ['invoice.payment_failed', 'subscription.payment_failed'],
    ['subscription.not_renew', 'subscription.cancellation_scheduled'],
    ['subscription.disable', 'subscription.cancelled'],
  ];
  for (const [event, expected] of cases) {
    const payload = { event, data: { subscription_code: 'SUB_synth123', metadata: { tenantId: 't1' }, next_payment_date: '2026-12-27T00:00:00.000Z' } };
    const { body, sig } = signed(payload);
    const evt = provider.verifyAndNormalize(body, sig);
    assert.ok(evt, event);
    assert.equal(evt.type, expected);
    assert.equal(evt.eventId, `${event}:SUB_synth123`);
    assert.deepEqual(evt.periodEnd, new Date('2026-12-27T00:00:00.000Z'));
  }
});

test('paystack: ignores unrelated events and other plans; ref-only events normalize unbound', () => {
  let { body, sig } = signed({ event: 'transfer.success', data: { id: 1, metadata: { tenantId: 't1' } } });
  assert.equal(provider.verifyAndNormalize(body, sig), null);
  // No metadata.tenantId but a subscription ref: normalizes WITHOUT tenantId;
  // the webhook router binds the tenant via the stored providerSubscriptionRef.
  ({ body, sig } = signed({ ...charge, data: { ...charge.data, metadata: {} } }));
  const unbound = provider.verifyAndNormalize(body, sig);
  assert.ok(unbound);
  assert.equal(unbound.tenantId, undefined);
  assert.equal(unbound.subscriptionRef, 'SUB_synth123');
  // Neither metadata nor any ref: unattributable, rejected.
  ({ body, sig } = signed({ event: 'subscription.not_renew', data: { metadata: {} } }));
  assert.equal(provider.verifyAndNormalize(body, sig), null);
  ({ body, sig } = signed({ ...charge, data: { ...charge.data, plan: { plan_code: 'PLN_other_product' } } }));
  assert.equal(provider.verifyAndNormalize(body, sig), null);
});

test('paystack webhook: charge.success requires exact amount and ZAR', () => {
  const wrongAmount = { ...charge, data: { ...charge.data, amount: 100 } };
  let { body, sig } = signed(wrongAmount);
  assert.equal(provider.verifyAndNormalize(body, sig), null);
  const wrongCurrency = { ...charge, data: { ...charge.data, currency: 'USD' } };
  ({ body, sig } = signed(wrongCurrency));
  assert.equal(provider.verifyAndNormalize(body, sig), null);
  const missingAmount = { ...charge, data: { ...charge.data } } as any;
  delete missingAmount.data.amount;
  ({ body, sig } = signed(missingAmount));
  assert.equal(provider.verifyAndNormalize(body, sig), null);
});
