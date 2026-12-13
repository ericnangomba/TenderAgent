/**
 * The morning digest when the live feed is stale: it sends from the list a
 * previous sync stored, says which date that is, and tells the operator when
 * nothing can go out instead of failing silently.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup, type TestApp } from './helpers';
import { runMorningDigest } from '../src/lib/server/morningEmail';

const KEY = 'k'.repeat(64);
const STALE = '2026-12-11T18:00:00.000Z'; // 20:00 SAST, a Friday

const api = (t: TestApp, path: string, cookie: string, method = 'GET', body?: any) =>
  fetch(`${t.baseUrl}${path}`, { method, headers: { 'Content-Type': 'application/json', cookie, origin: t.baseUrl }, body: body ? JSON.stringify(body) : undefined });

function tender(ref: string, closingDate: string): any {
  return {
    referenceNumber: ref,
    title: `Tender ${ref}`,
    closingDate,
    issuingDepartment: 'City of X',
    province: 'Western Cape',
    category: 'ICT & Technology',
    estimatedBudget: '',
    rawTextExcerpt: 'Supply of laptops',
    sourceUrl: 'https://www.etenders.gov.za/x',
    documents: [],
    source: 'National Treasury eTenders portal (etenders.gov.za)',
    requirementsKnown: false,
    publishedAt: null,
  };
}

/** The operator: an account whose id is in ADMIN_USER_IDS. */
async function seedOperator(t: TestApp, email: string): Promise<void> {
  const now = new Date();
  await t.foundation.repos.tenants.create({ id: 'operator-tenant', companyName: 'Operator', createdAt: now });
  await t.foundation.repos.users.create({ id: 'operator-user', tenantId: 'operator-tenant', email, passwordHash: 'x', createdAt: now });
  (t.foundation.config as any).adminUserIds = ['operator-user'];
}

test('a stale feed sends from the stored list and states the date it is from', async () => {
  const t = await startTestApp({ profileFieldKey: KEY } as any);
  try {
    const u = await signup(t.baseUrl, 'stale-archive@test.example');
    await api(t, '/api/morning-email', u.cookie, 'POST', { optedIn: true });
    // The live feed has not answered; a previous sync stored this tender.
    t.tenderStore.clear();
    await t.foundation.repos.tenderArchive!.upsert([tender('ARCH/1', '2099-01-01T10:00:00Z')]);

    t.mailSender.outbox.length = 0;
    const deps = { ...t.morningDeps, allowlist: ['stale-archive@test.example'], status: { ...t.morningDeps.status, lastSyncedAt: STALE } };
    const r: any = await runMorningDigest(deps);

    assert.equal(r.ran, true);
    assert.equal(r.sent, 1, 'the stored list is sent rather than bailing');
    assert.equal(r.stale, true);
    assert.equal(t.mailSender.outbox.length, 1);
    const mail = t.mailSender.outbox[0];
    assert.equal(mail.to, 'stale-archive@test.example');
    assert.match(mail.text, /live tender feed is not answering/i);
    assert.match(mail.text, /last good pull on Fri 11 Dec 2026, 20:00/i, 'the email states the date the list is from');
    assert.match(mail.text, /Tender ARCH\/1/);
  } finally {
    await stopTestApp(t);
  }
});

test('with nothing stored, no digest is invented and the operator is told', async () => {
  const t = await startTestApp({ profileFieldKey: KEY } as any);
  try {
    await seedOperator(t, 'ops@test.example');
    const u = await signup(t.baseUrl, 'no-list@test.example');
    await api(t, '/api/morning-email', u.cookie, 'POST', { optedIn: true });
    t.tenderStore.clear();

    t.mailSender.outbox.length = 0;
    const r: any = await runMorningDigest({ ...t.morningDeps, allowlist: ['no-list@test.example'], status: { ...t.morningDeps.status, lastSyncedAt: null } });

    assert.equal(r.ran, false);
    assert.equal(r.reason, 'no_tenders');
    assert.deepEqual(t.mailSender.outbox.map(m => m.to), ['ops@test.example'], 'the operator is told, no client email is invented');
    assert.match(t.mailSender.outbox[0].subject, /morning email did not go out \(no_tenders\)/);
    assert.match(t.mailSender.outbox[0].text, /no_tenders/);
  } finally {
    await stopTestApp(t);
  }
});

test('a stored list where every tender has closed sends nothing, and says so to the operator', async () => {
  const t = await startTestApp({ profileFieldKey: KEY } as any);
  try {
    await seedOperator(t, 'ops2@test.example');
    const u = await signup(t.baseUrl, 'all-closed@test.example');
    await api(t, '/api/morning-email', u.cookie, 'POST', { optedIn: true });
    t.tenderStore.clear();
    await t.foundation.repos.tenderArchive!.upsert([tender('CLOSED/1', '2026-12-01T10:00:00Z')]);

    t.mailSender.outbox.length = 0;
    const r: any = await runMorningDigest({ ...t.morningDeps, allowlist: ['all-closed@test.example'], status: { ...t.morningDeps.status, lastSyncedAt: STALE } });

    assert.equal(r.ran, true);
    assert.equal(r.sent, 0, 'a list of closed tenders is not worth an email');
    const to = t.mailSender.outbox.map(m => m.to);
    assert.deepEqual(to, ['ops2@test.example']);
    assert.match(t.mailSender.outbox[0].subject, /nothing_sent/);
    assert.match(t.mailSender.outbox[0].text, /Nothing to send: 1/);
  } finally {
    await stopTestApp(t);
  }
});

test('a fresh feed still sends, and the email does not claim the feed is down', async () => {
  const t = await startTestApp({ profileFieldKey: KEY } as any);
  try {
    const u = await signup(t.baseUrl, 'fresh@test.example');
    await api(t, '/api/morning-email', u.cookie, 'POST', { optedIn: true });
    t.tenderStore.set('FRESH/1', tender('FRESH/1', '2099-01-01T10:00:00Z'));

    t.mailSender.outbox.length = 0;
    const r: any = await runMorningDigest({ ...t.morningDeps, allowlist: ['fresh@test.example'] });

    assert.equal(r.sent, 1);
    assert.equal(r.stale, false);
    assert.match(t.mailSender.outbox[0].text, /Tender feed last updated/i);
    assert.doesNotMatch(t.mailSender.outbox[0].text, /not answering/i);
  } finally {
    await stopTestApp(t);
  }
});
