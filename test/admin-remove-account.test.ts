/**
 * Operator removal of a single account, from the admin panel.
 *
 * The rules are enforced on the server, not in the panel: a non-admin is
 * refused, an operator cannot remove themselves, the last administrator cannot
 * be removed, the confirm step must name the account, and the removal record
 * names who was removed, when and by whom. Removing an account creates no
 * entitlement and changes no other account.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup, type TestApp } from './helpers';
import { removalBlockReason } from '../src/lib/server/accountRemoval';

let t: TestApp;
before(async () => { t = await startTestApp({ authRateLimit: { maxAttempts: 1000, windowMs: 60_000 } }); });
after(async () => { await stopTestApp(t); });

const admin = async () => {
  const account = await signup(t.baseUrl, `operator-${Math.random().toString(16).slice(2, 8)}@example.com`);
  t.foundation.config.adminUserIds.push(account.userId);
  return account;
};

const remove = async (cookie: string, body: unknown) => {
  const response = await fetch(`${t.baseUrl}/api/admin/accounts/remove`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
};

const accounts = async (cookie: string) => {
  const response = await fetch(`${t.baseUrl}/api/admin/beta`, { headers: { cookie } });
  return (await response.json()).accounts as any[];
};

const removed = async (cookie: string) => {
  const response = await fetch(`${t.baseUrl}/api/admin/accounts/removed`, { headers: { cookie } });
  return (await response.json()).removed as any[];
};

test('a non-admin caller is refused, and nothing is removed', async () => {
  const operator = await admin();
  const target = await signup(t.baseUrl, 'target-nonadmin@example.com');
  const intruder = await signup(t.baseUrl, 'intruder@example.com');
  const attempt = await remove(intruder.cookie, { userId: target.userId, tenantId: target.tenantId, confirmation: 'target-nonadmin@example.com' });
  assert.equal(attempt.status, 403);
  assert.equal(attempt.body.error, 'admin_required');
  const list = await accounts(operator.cookie);
  assert.ok(list.some(a => a.email === 'target-nonadmin@example.com'), 'target still present');
});

test('the confirm step must name the account by its email', async () => {
  const operator = await admin();
  const target = await signup(t.baseUrl, 'target-confirm@example.com');
  for (const confirmation of ['', 'someone-else@example.com', undefined]) {
    const attempt = await remove(operator.cookie, { userId: target.userId, tenantId: target.tenantId, confirmation });
    assert.equal(attempt.status, 400);
    assert.equal(attempt.body.error, 'confirmation_must_name_the_account');
  }
  const list = await accounts(operator.cookie);
  assert.ok(list.some(a => a.email === 'target-confirm@example.com'), 'target still present after refused confirmations');
});

test('an operator cannot remove their own account', async () => {
  const operator = await admin();
  const me = await (await fetch(`${t.baseUrl}/api/auth/me`, { headers: { cookie: operator.cookie } })).json();
  const self = await remove(operator.cookie, { userId: me.userId, tenantId: me.tenantId, confirmation: me.email });
  assert.equal(self.status, 400);
  assert.equal(self.body.error, 'cannot_remove_own_account');
  const list = await accounts(operator.cookie);
  assert.ok(list.some(a => a.email === me.email), 'operator still present');
});

test('an unknown account is not found', async () => {
  const operator = await admin();
  const attempt = await remove(operator.cookie, { userId: 'no-such-user', tenantId: 'no-such-tenant', confirmation: 'x@example.com' });
  assert.equal(attempt.status, 404);
  assert.equal(attempt.body.error, 'account_not_found');
});

test('removing an account deletes it, records who was removed and by whom, and grants nothing', async () => {
  const operator = await admin();
  const target = await signup(t.baseUrl, 'target-removed@example.com', 'correct horse 9');
  // A comped beta entitlement is exactly what an operator-removed account can
  // still be holding; it must go with the account, and it must not leave a
  // restore-reconciliation ledger row behind the way the self-serve erasure does.
  await t.foundation.repos.entitlements.put({ tenantId: target.tenantId, planId: 'test_cohort', status: 'active', currentPeriodEnd: null, cancelAtPeriodEnd: false, providerName: 'operator_comp', providerSubscriptionRef: null, refundedAt: null, lastEventAt: null, lastEventId: null, updatedAt: new Date() });
  const before = await accounts(operator.cookie);
  assert.ok(before.some(a => a.email === 'target-removed@example.com'));
  const beforeCount = before.length;

  const attempt = await remove(operator.cookie, { userId: target.userId, tenantId: target.tenantId, confirmation: 'target-removed@example.com' });
  assert.equal(attempt.status, 200);
  assert.equal(attempt.body.success, true);
  assert.equal(attempt.body.removed.email, 'target-removed@example.com');

  const after = await accounts(operator.cookie);
  assert.equal(after.length, beforeCount - 1, 'exactly one account left the list');
  assert.ok(!after.some(a => a.email === 'target-removed@example.com'), 'removed account is gone');

  const record = (await removed(operator.cookie))[0];
  assert.equal(record.email, 'target-removed@example.com');
  assert.ok(record.companyName, 'record names the company');
  assert.ok(record.removedAt, 'record names when');
  assert.ok(record.removedByEmail, 'record names who removed it');

  const login = await fetch(`${t.baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'target-removed@example.com', password: 'correct horse 9' }),
  });
  assert.equal(login.status, 401);
  assert.equal(await t.foundation.repos.entitlements.get(target.tenantId), null, 'the entitlement went with the account');
  const ledger = await t.foundation.repos.deletionLedger!.list();
  assert.ok(!ledger.some(entry => entry.tenantId === target.tenantId), 'an operator removal writes no restore-reconciliation ledger row');
  for (const account of after) {
    assert.equal(account.planId, null, `no plan granted to ${account.email}`);
  }
});

test('a paid subscription is refused by the store, and nothing is removed', async () => {
  const operator = await admin();
  const target = await signup(t.baseUrl, 'target-paid@example.com', 'correct horse 9');
  await t.foundation.repos.entitlements.put({ tenantId: target.tenantId, planId: 'pro', status: 'active', currentPeriodEnd: new Date(Date.now() + 20 * 86400000), cancelAtPeriodEnd: false, providerName: 'paystack', providerSubscriptionRef: 'sub_live_1', refundedAt: null, lastEventAt: null, lastEventId: null, updatedAt: new Date() });
  const attempt = await remove(operator.cookie, { userId: target.userId, tenantId: target.tenantId, confirmation: 'target-paid@example.com' });
  assert.equal(attempt.status, 409);
  assert.equal(attempt.body.error, 'billing_resolution_required');
  const list = await accounts(operator.cookie);
  assert.ok(list.some(a => a.email === 'target-paid@example.com'), 'the paid account survives a refused removal');
  assert.ok(await t.foundation.repos.entitlements.get(target.tenantId), 'its entitlement is untouched');
});

test('the last-administrator rule refuses before anything is deleted', () => {
  // The route cannot reach this state while admin status comes from config (an
  // operator is always an admin, so a survivor exists), so the rule itself is
  // asserted directly: the panel and the route share this one function.
  assert.equal(removalBlockReason({ targetUserId: 'a', actorUserId: 'a', targetIsAdmin: false, otherExistingAdminCount: 1 }), 'cannot_remove_own_account');
  assert.equal(removalBlockReason({ targetUserId: 'b', actorUserId: 'a', targetIsAdmin: true, otherExistingAdminCount: 0 }), 'last_admin_account');
  assert.equal(removalBlockReason({ targetUserId: 'b', actorUserId: 'a', targetIsAdmin: true, otherExistingAdminCount: 1 }), null);
  assert.equal(removalBlockReason({ targetUserId: 'b', actorUserId: 'a', targetIsAdmin: false, otherExistingAdminCount: 0 }), null);
});
