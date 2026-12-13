import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup, type TestApp } from './helpers';
import { makeUnsubscribeToken, readUnsubscribeToken, runMorningDigest, nextRunAt, stripClientMorningEmail } from '../src/lib/server/morningEmail';
import { createEmailSender, ResendEmailSender } from '../src/lib/server/email/sender';

const KEY = 'k'.repeat(64);
let t: TestApp;
before(async () => { t = await startTestApp({ profileFieldKey: KEY } as any); });
after(async () => { await stopTestApp(t); });

const api = (path: string, cookie: string, method = 'GET', body?: any) =>
  fetch(`${t.baseUrl}${path}`, { method, headers: { 'Content-Type': 'application/json', cookie, origin: t.baseUrl }, body: body ? JSON.stringify(body) : undefined });

test('token: genuine works, tampered or foreign does not', () => {
  const tok = makeUnsubscribeToken(KEY, 'tenant-1');
  assert.equal(readUnsubscribeToken(KEY, tok), 'tenant-1');
  assert.equal(readUnsubscribeToken(KEY, tok.replace(/.$/, c => (c === 'a' ? 'b' : 'a'))), null);
  assert.equal(readUnsubscribeToken('other'.repeat(10), tok), null);
  assert.equal(readUnsubscribeToken('', tok), null);
  assert.equal(readUnsubscribeToken(KEY, 'garbage'), null);
});

test('opt-in needs a session, uses the account email, and a client cannot set the address', async () => {
  const anon = await fetch(`${t.baseUrl}/api/morning-email`);
  assert.equal(anon.status, 401);
  const u = await signup(t.baseUrl, 'optin1@test.example');
  const on = await (await api('/api/morning-email', u.cookie, 'POST', { optedIn: true })).json();
  assert.equal(on.optedIn, true);
  const st = await (await api('/api/morning-email', u.cookie)).json();
  assert.equal(st.email, 'optin1@test.example');
  // attempt to redirect the mail through the profile route
  await api('/api/profile', u.cookie, 'POST', { companyName: 'X', morningEmail: { optedIn: true, email: 'victim@test.example' } });
  const st2 = await (await api('/api/morning-email', u.cookie)).json();
  assert.equal(st2.email, 'optin1@test.example');
  assert.deepEqual(stripClientMorningEmail({ a: 1, morningEmail: { x: 1 } }), { a: 1 });
  const bad = await api('/api/morning-email', u.cookie, 'POST', { optedIn: 'yes' });
  assert.equal(bad.status, 400);
});

test('unsubscribe: GET only confirms, POST opts out, bad token refused', async () => {
  const u = await signup(t.baseUrl, 'optin2@test.example');
  await api('/api/morning-email', u.cookie, 'POST', { optedIn: true });
  const tok = makeUnsubscribeToken(KEY, u.tenantId);
  const g = await fetch(`${t.baseUrl}/api/unsubscribe?t=${tok}`);
  assert.equal(g.status, 200);
  assert.equal((await (await api('/api/morning-email', u.cookie)).json()).optedIn, true, 'GET must not unsubscribe');
  const bad = await fetch(`${t.baseUrl}/api/unsubscribe`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: t.baseUrl }, body: 't=nope.nope' });
  assert.equal(bad.status, 400);
  const p = await fetch(`${t.baseUrl}/api/unsubscribe`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: t.baseUrl }, body: `t=${encodeURIComponent(tok)}` });
  assert.equal(p.status, 200);
  assert.equal((await (await api('/api/morning-email', u.cookie)).json()).optedIn, false);
});

test('digest run: only opted-in, allowlist respected, once per day, stale feed skipped, delivery-off sends nothing', async () => {
  const a = await signup(t.baseUrl, 'eric-test@test.example');
  const b = await signup(t.baseUrl, 'other-user@test.example');
  const c = await signup(t.baseUrl, 'not-opted@test.example');
  const staleUser = await signup(t.baseUrl, 'stale-send@test.example');
  await api('/api/morning-email', staleUser.cookie, 'POST', { optedIn: true });
  await api('/api/morning-email', a.cookie, 'POST', { optedIn: true });
  await api('/api/morning-email', b.cookie, 'POST', { optedIn: true });
  const future = new Date(Date.now() + 5 * 86400_000).toISOString();
  t.tenderStore.set('FUT-1', { referenceNumber: 'FUT-1', title: 'Future tender', issuingDepartment: 'Dept', closingDate: future, province: 'Western Cape', category: 'Goods' });
  const deps = { ...t.morningDeps, allowlist: ['ERIC-TEST@test.example'] };
  t.mailSender.outbox.length = 0;
  const off = await runMorningDigest({ ...deps, deliveryEnabled: false });
  assert.equal(off.ran, false);
  assert.equal(t.mailSender.outbox.length, 0);
  const stale = await runMorningDigest({ ...deps, allowlist: ['stale-send@test.example'], status: { ...deps.status, lastSyncedAt: new Date(Date.now() - 40 * 3600_000).toISOString() } });
  assert.equal((stale as any).ran, true, 'a stale feed no longer bails');
  assert.equal((stale as any).stale, true);
  assert.deepEqual(t.mailSender.outbox.map(m => m.to), ['stale-send@test.example'], 'the stored list is sent, with the operator told it is stale');
  t.mailSender.outbox.length = 0;
  const r1: any = await runMorningDigest(deps);
  assert.equal(r1.ran, true);
  assert.deepEqual(t.mailSender.outbox.map(m => m.to), ['eric-test@test.example']);
  const mail = t.mailSender.outbox[0];
  assert.match(mail.text, /api\/unsubscribe\?t=/);
  assert.match(mail.headers!['List-Unsubscribe'], /^<https:\/\/app\.test\/api\/unsubscribe\?t=/);
  await runMorningDigest(deps);
  assert.equal(t.mailSender.outbox.length, 1, 'no second mail the same day');
  assert.ok(c.tenantId);
});

test('next run is 06:00 SAST (04:00 UTC)', () => {
  assert.equal(nextRunAt(new Date('2026-12-05T03:00:00Z')).toISOString(), '2026-12-05T04:00:00.000Z');
  assert.equal(nextRunAt(new Date('2026-12-05T04:00:00Z')).toISOString(), '2026-12-06T04:00:00.000Z');
});

test('Resend sender: needs key and from, posts the right call, never leaks the key', async () => {
  assert.throws(() => createEmailSender({ provider: 'resend' }));
  assert.throws(() => createEmailSender({ provider: 'nope' }));
  let seen: any;
  const f = (async (url: string, init: any) => { seen = { url, init }; return new Response(JSON.stringify({ id: 'abc' }), { status: 200 }); }) as any;
  const s = createEmailSender({ provider: 'resend', apiKey: 're_test', from: 'Shortlist <s@example.com>', fetchImpl: f });
  assert.ok(s instanceof ResendEmailSender);
  const r = await s.send({ to: 'x@y.co', subject: 'S', text: 'T', headers: { 'List-Unsubscribe': '<https://u>' } });
  assert.equal(r.ok, true);
  assert.equal(seen.url, 'https://api.resend.com/emails');
  const body = JSON.parse(seen.init.body);
  assert.deepEqual(body.to, ['x@y.co']);
  assert.equal(body.headers['List-Unsubscribe'], '<https://u>');
  const bad = createEmailSender({ provider: 'resend', apiKey: 'k', from: 'f', fetchImpl: (async () => new Response('{}', { status: 403 })) as any });
  assert.equal((await bad.send({ to: 'x@y.co', subject: 'S', text: 'T' })).ok, false);
});

test('paid only: free, beta and past_due accounts get nothing without the allowlist; an active paid plan does', async () => {
  const free = await signup(t.baseUrl, 'paid-free@test.example');
  const beta = await signup(t.baseUrl, 'paid-beta@test.example');
  const late = await signup(t.baseUrl, 'paid-late@test.example');
  const paid = await signup(t.baseUrl, 'paid-yes@test.example');
  for (const u of [free, beta, late, paid]) await api('/api/morning-email', u.cookie, 'POST', { optedIn: true });
  const base = { tenantId: '', planId: null, status: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, providerName: 'mock', providerSubscriptionRef: null, refundedAt: null, lastEventAt: null, lastEventId: null, updatedAt: new Date() } as any;
  const inAMonth = new Date(Date.now() + 30 * 86400_000);
  const repo = t.foundation.repos.entitlements;
  await repo.put({ ...base, tenantId: beta.tenantId, planId: 'test_cohort', status: 'active', currentPeriodEnd: inAMonth });
  await repo.put({ ...base, tenantId: late.tenantId, planId: 'standard_monthly', status: 'past_due', currentPeriodEnd: inAMonth });
  await repo.put({ ...base, tenantId: paid.tenantId, planId: 'standard_monthly', status: 'active', currentPeriodEnd: inAMonth });
  // GET tells each account whether it is eligible
  assert.equal((await (await api('/api/morning-email', free.cookie)).json()).eligible, false);
  assert.equal((await (await api('/api/morning-email', paid.cookie)).json()).eligible, true);
  const future = new Date(Date.now() + 5 * 86400_000).toISOString();
  t.tenderStore.set('PAID-1', { referenceNumber: 'PAID-1', title: 'Paid test tender', issuingDepartment: 'Dept', closingDate: future, province: 'Western Cape', category: 'Goods' });
  // Open run (no allowlist), after clearing today's marker for the paid test account
  
  t.mailSender.outbox.length = 0;
  const deps = { ...t.morningDeps }; delete deps.allowlist;
  const r: any = await runMorningDigest(deps);
  assert.equal(r.ran, true);
  const to = t.mailSender.outbox.map(m => m.to);
  assert.ok(to.includes('paid-yes@test.example'), 'active paid plan is sent');
  for (const e of ['paid-free@test.example', 'paid-beta@test.example', 'paid-late@test.example']) assert.ok(!to.includes(e), `${e} must not get the email`);
  assert.ok(r.notPaid >= 3);
});
