import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup, type TestApp } from './helpers';

let t: TestApp;
before(async () => { t = await startTestApp({} as any); });
after(async () => { await stopTestApp(t); });

test('paid clients: admin-only list shows paid plan, status, start, amount, renewal and audit trail (synthetic data)', async () => {
  const admin = await signup(t.baseUrl, 'pc-admin@test.example');
  const paid = await signup(t.baseUrl, 'pc-paid@test.example');
  const free = await signup(t.baseUrl, 'pc-free@test.example');
  const beta = await signup(t.baseUrl, 'pc-beta@test.example');
  t.foundation.config.adminUserIds.push(admin.userId);
  const end = new Date(Date.now() + 20 * 86400_000);
  const base = { planId: null, status: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, providerName: 'paystack', providerSubscriptionRef: 'SUB_synthetic', refundedAt: null, lastEventAt: null, lastEventId: null, updatedAt: new Date() } as any;
  await t.foundation.repos.entitlements.put({ ...base, tenantId: paid.tenantId, planId: 'standard_monthly', status: 'active', currentPeriodEnd: end });
  await t.foundation.repos.entitlements.put({ ...base, tenantId: beta.tenantId, planId: 'test_cohort', status: 'active', currentPeriodEnd: end });
  await t.foundation.repos.billingEvents.record({ eventId: 'evt_syn_1', provider: 'paystack', type: 'subscription.create', tenantId: paid.tenantId, occurredAt: new Date(Date.now() - 10 * 86400_000), receivedAt: new Date() } as any);
  await t.foundation.repos.billingEvents.record({ eventId: 'evt_syn_2', provider: 'paystack', type: 'charge.success', tenantId: paid.tenantId, occurredAt: new Date(Date.now() - 1 * 86400_000), receivedAt: new Date() } as any);

  assert.equal((await fetch(t.baseUrl + '/api/admin/paid-clients')).status, 401);
  assert.equal((await fetch(t.baseUrl + '/api/admin/paid-clients', { headers: { cookie: free.cookie } })).status, 403);
  const res = await fetch(t.baseUrl + '/api/admin/paid-clients', { headers: { cookie: admin.cookie } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.clients.length, 1); // free and test cohort are not paying clients
  const c = body.clients[0];
  assert.equal(c.email, 'pc-paid@test.example');
  assert.equal(c.status, 'active');
  assert.ok(c.amountZAR > 0);
  assert.ok(c.startedAt && c.nextRenewal && c.lastChangedAt);
  assert.equal(c.audit.length, 2);
  assert.equal(c.audit[0].type, 'charge.success'); // newest first
  assert.ok(!JSON.stringify(body).match(/cardNumber|cvv|last4|authorization_code/i));
});
