/**
 * Enquiry reference on sign-up: a tracked link (?ref=QD-1234) is recorded
 * against the new account and reported to the operator, and nothing else.
 * The reference is never an input to access, plan or credits.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup, type TestApp } from './helpers';

let t: TestApp;
// Many sign-ups in one test run: lift the per-IP auth throttle this suite would
// otherwise trip (the throttle itself is covered by auth-flow/security tests).
before(async () => { t = await startTestApp({ authRateLimit: { maxAttempts: 1000, windowMs: 60_000 } }); });
after(async () => { await stopTestApp(t); });

async function signupWithRef(email: string, ref?: unknown) {
  const res = await fetch(`${t.baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'correct horse 9', companyName: 'Ref Test Co', ...(ref === undefined ? {} : { ref }) }),
  });
  return { res, body: await res.json() };
}

test('a well-formed ref is stored on the new user and shown in the operator list', async () => {
  const { res } = await signupWithRef('ref-kept@example.com', 'QD-1234');
  assert.equal(res.status, 200);
  const user = await t.foundation.repos.users.getByEmail('ref-kept@example.com');
  assert.ok(user);
  assert.equal(user!.signupRef, 'QD-1234');

  // The operator sees it on the account row, and the ref granted nothing.
  const operator = await signup(t.baseUrl, 'ref-operator@example.com');
  t.foundation.config.adminUserIds.push(operator.userId);
  const list = await (await fetch(`${t.baseUrl}/api/admin/beta?q=ref-kept`, { headers: { cookie: operator.cookie } })).json();
  const row = list.accounts.find((a: any) => a.email === 'ref-kept@example.com');
  assert.ok(row, 'account row present');
  assert.equal(row.signupRef, 'QD-1234');
  assert.equal(row.planId, null);
  assert.equal(row.status, 'none');
  const ent = await t.foundation.repos.entitlements.get(user!.tenantId);
  assert.equal(ent, null);
});

test('no ref means no source recorded', async () => {
  const { res } = await signupWithRef('ref-none@example.com');
  assert.equal(res.status, 200);
  const user = await t.foundation.repos.users.getByEmail('ref-none@example.com');
  assert.equal(user!.signupRef ?? null, null);
});

test('anything that is not QD-<digits> is dropped, not stored', async () => {
  const junk: unknown[] = [
    'QD-abc',
    'qd-1234',
    'QD-',
    'QD-1234567890',
    ' QD-12 OR 1=1 ',
    '<script>alert(1)</script>',
    'XQD-99',
    1234,
    { toString: () => 'QD-7' },
    ['QD-7'],
  ];
  for (const [i, value] of junk.entries()) {
    const email = `ref-junk-${i}@example.com`;
    const { res } = await signupWithRef(email, value);
    assert.equal(res.status, 200, `signup accepted for junk case ${i}`);
    const user = await t.foundation.repos.users.getByEmail(email);
    assert.equal(user!.signupRef ?? null, null, `junk case ${i} was stored`);
  }
});
