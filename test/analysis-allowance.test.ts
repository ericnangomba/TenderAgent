/**
 * Operator analysis allowance: one named account, a bounded grant, no rewrite
 * of what the account already used.
 *
 * These are synthetic accounts on the in-memory store. Nothing here touches a
 * live account, and the admin routes are exercised through the same session
 * boundary the deployment uses.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup } from './helpers';
import { grantAnalyses, allowanceFor, MAX_GRANT_ANALYSES, MAX_BONUS_PER_PERIOD } from '../src/lib/server/analysisAllowance';
import { checkAccess, currentPeriodKey, FREEMIUM_INCLUDED_ANALYSES } from '../src/lib/server/entitlement';

const NOW = new Date('2026-12-16T12:00:00.000Z');

test('a grant adds allowance and leaves the consumed count exactly as it was', async () => {
  const app = await startTestApp();
  try {
    const tester = await signup(app.baseUrl, 'tester@example.com');
    const repos = app.foundation.repos, config = app.foundation.config;
    const periodKey = currentPeriodKey(NOW);
    for (let i = 0; i < FREEMIUM_INCLUDED_ANALYSES; i++) await repos.usage.increment(tester.tenantId, periodKey, 'analyses');

    assert.equal((await checkAccess(repos, config, tester.tenantId, 'analysis', NOW)).allowed, false, 'the free allowance is spent');

    const result = await grantAnalyses(repos, config, {
      email: 'tester@example.com', amount: 3, confirmation: 'tester@example.com',
    }, NOW);
    assert.equal(result.ok, true);

    const counter = await repos.usage.get(tester.tenantId, periodKey);
    assert.equal(counter.analyses, FREEMIUM_INCLUDED_ANALYSES, 'used count is untouched: history is preserved');
    assert.equal(counter.bonusAnalyses, 3);

    // Exactly three more analyses, then the allowance is spent again.
    for (let i = 0; i < 3; i++) {
      assert.equal((await checkAccess(repos, config, tester.tenantId, 'analysis', NOW)).allowed, true, `analysis ${i + 1} allowed`);
      await repos.usage.increment(tester.tenantId, periodKey, 'analyses');
    }
    assert.equal((await checkAccess(repos, config, tester.tenantId, 'analysis', NOW)).allowed, false, 'the grant is spent, not unlimited');
    assert.equal((await repos.usage.get(tester.tenantId, periodKey)).analyses, FREEMIUM_INCLUDED_ANALYSES + 3);
  } finally { await stopTestApp(app); }
});

test('a grant never touches the entitlement, the plan or another quota', async () => {
  const app = await startTestApp();
  try {
    const tester = await signup(app.baseUrl, 'tester2@example.com');
    const repos = app.foundation.repos, config = app.foundation.config;
    const periodKey = currentPeriodKey(NOW);
    await repos.usage.increment(tester.tenantId, periodKey, 'serpapiLookups');
    const entBefore = await repos.entitlements.get(tester.tenantId);

    const result = await grantAnalyses(repos, config, { email: 'tester2@example.com', amount: 2, confirmation: 'tester2@example.com' }, NOW);
    assert.equal(result.ok, true);

    const counter = await repos.usage.get(tester.tenantId, periodKey);
    assert.equal(counter.bonusAnalyses, 2);
    assert.equal(counter.serpapiLookups, 1, 'the paid-lookup quota is untouched');
    assert.deepEqual(await repos.entitlements.get(tester.tenantId), entBefore, 'the entitlement row is untouched');
  } finally { await stopTestApp(app); }
});

test('the request is bounded and must name the account', async () => {
  const app = await startTestApp();
  try {
    const tester = await signup(app.baseUrl, 'tester3@example.com');
    const repos = app.foundation.repos, config = app.foundation.config;

    const wrongName = await grantAnalyses(repos, config, { email: 'tester3@example.com', amount: 3, confirmation: 'someone@example.com' }, NOW);
    assert.equal(wrongName.ok, false);
    assert.equal((wrongName as any).error, 'confirmation_must_name_the_account');
    assert.equal((wrongName as any).account.email, 'tester3@example.com');

    for (const amount of [0, -3, 1.5, 'lots', NaN]) {
      const bad = await grantAnalyses(repos, config, { email: 'tester3@example.com', amount, confirmation: 'tester3@example.com' }, NOW);
      assert.equal(bad.ok, false, `amount ${String(amount)} is refused`);
    }
    const tooBig = await grantAnalyses(repos, config, { email: 'tester3@example.com', amount: MAX_GRANT_ANALYSES + 1, confirmation: 'tester3@example.com' }, NOW);
    assert.equal((tooBig as any).error, 'amount_out_of_range');

    const unknown = await grantAnalyses(repos, config, { email: 'nobody@example.com', amount: 3, confirmation: 'nobody@example.com' }, NOW);
    assert.equal((unknown as any).error, 'account_not_found');

    // Nothing landed from any refused request.
    const counter = await repos.usage.get(tester.tenantId, currentPeriodKey(NOW));
    assert.equal(counter.bonusAnalyses ?? 0, 0);
  } finally { await stopTestApp(app); }
});

test('grants are capped per period, however many are made', async () => {
  const app = await startTestApp();
  try {
    await signup(app.baseUrl, 'tester4@example.com');
    const repos = app.foundation.repos, config = app.foundation.config;
    let granted = 0;
    for (let i = 0; i < 10; i++) {
      const r = await grantAnalyses(repos, config, { email: 'tester4@example.com', amount: MAX_GRANT_ANALYSES, confirmation: 'tester4@example.com' }, NOW);
      if (!r.ok) { assert.equal(r.error, 'period_bonus_cap_reached'); break; }
      granted += MAX_GRANT_ANALYSES;
    }
    assert.equal(granted, MAX_BONUS_PER_PERIOD);
    const snap = await allowanceFor(repos, config, 'tester4@example.com', NOW);
    assert.equal(snap!.bonus, MAX_BONUS_PER_PERIOD);
  } finally { await stopTestApp(app); }
});

test('admin routes: operator only, and the account page shows the granted allowance', async () => {
  const app = await startTestApp();
  try {
    const tester = await signup(app.baseUrl, 'tester5@example.com');
    const plain = await signup(app.baseUrl, 'plain2@example.com');
    app.foundation.config.adminUserIds.push(plain.userId);

    // Non-admin is refused, signed-out is refused: the control is operator-only.
    const anon = await fetch(`${app.baseUrl}/api/admin/analyses?email=tester5@example.com`);
    assert.equal(anon.status, 401);
    const asTester = await fetch(`${app.baseUrl}/api/admin/analyses?email=tester5@example.com`, { headers: { cookie: tester.cookie } });
    assert.equal(asTester.status, 403);

    const lookup = await fetch(`${app.baseUrl}/api/admin/analyses?email=tester5@example.com`, { headers: { cookie: plain.cookie } });
    assert.equal(lookup.status, 200);
    const looked = await lookup.json();
    assert.equal(looked.allowance.remaining, FREEMIUM_INCLUDED_ANALYSES);

    const grant = await fetch(`${app.baseUrl}/api/admin/analyses/grant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: plain.cookie },
      body: JSON.stringify({ email: 'tester5@example.com', amount: 3, confirmation: 'tester5@example.com' }),
    });
    assert.equal(grant.status, 200);
    const granted = await grant.json();
    assert.equal(granted.success, true);
    assert.equal(granted.allowance.remaining, FREEMIUM_INCLUDED_ANALYSES + 3, 'the response reports the state after the write');

    // The tester's own account page carries the raised allowance, so the app
    // and the guard agree about what they are entitled to.
    const account = await fetch(`${app.baseUrl}/api/account`, { headers: { cookie: tester.cookie } });
    const body = await account.json();
    assert.equal(body.account.freemium.includedAnalyses, FREEMIUM_INCLUDED_ANALYSES + 3);
    assert.equal(body.account.usage.bonusAnalyses, 3);
    assert.equal(body.account.usage.analyses, 0, 'no consumption was invented or rewritten');
  } finally { await stopTestApp(app); }
});

test('a refused grant reports the error and changes nothing', async () => {
  const app = await startTestApp();
  try {
    const tester = await signup(app.baseUrl, 'tester6@example.com');
    const operator = await signup(app.baseUrl, 'operator2@example.com');
    app.foundation.config.adminUserIds.push(operator.userId);

    const mismatch = await fetch(`${app.baseUrl}/api/admin/analyses/grant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: operator.cookie },
      body: JSON.stringify({ email: 'tester6@example.com', amount: 3, confirmation: 'typo@example.com' }),
    });
    assert.equal(mismatch.status, 400);
    const body = await mismatch.json();
    assert.equal(body.success, false);
    assert.equal(body.error, 'confirmation_must_name_the_account');
    assert.equal(body.account.email, 'tester6@example.com');

    const counter = await app.foundation.repos.usage.get(tester.tenantId, currentPeriodKey(new Date()));
    assert.equal(counter.bonusAnalyses ?? 0, 0);
  } finally { await stopTestApp(app); }
});
