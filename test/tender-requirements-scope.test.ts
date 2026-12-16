/**
 * A reading an account makes of a tender's document stays that account's own:
 * it changes their shortlist and their morning email, and nobody else's.
 *
 * This is the regression the shared-record version introduced: /api/analyze
 * wrote the checklist onto the public feed record, so the first account to
 * analyze a tender changed what every other account's shortlist said about it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup, type TestApp } from './helpers';
import { recordTenderRequirements } from '../src/lib/server/tenderRequirements';
import { runMorningDigest } from '../src/lib/server/morningEmail';

const KEY = 'k'.repeat(64);
const REF = 'SCOPE/1';

const api = (t: TestApp, path: string, cookie: string, method = 'GET', body?: any) =>
  fetch(`${t.baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', cookie, origin: t.baseUrl },
    body: body ? JSON.stringify(body) : undefined,
  });

function tender(): any {
  return {
    referenceNumber: REF,
    title: `Tender ${REF}`,
    closingDate: '2099-01-01T10:00:00Z',
    issuingDepartment: 'City of X',
    province: 'Western Cape',
    category: 'ICT & Technology',
    estimatedBudget: '',
    rawTextExcerpt: 'Supply of laptops',
    sourceUrl: 'https://www.etenders.gov.za/x',
    documents: [],
    requirementsKnown: false,
  };
}

const ANALYSED = {
  extractedComplianceChecklist: {
    csdRequired: true,
    sarsPinRequired: true,
    bbbeeRequired: true,
    coidaRequired: false,
    additionalDocuments: [],
  },
};

const PROFILE = {
  csdNumber: 'MAAA0123456',
  taxComplianceStatusPin: '1234567890',
  bbbeeLevel: 2,
  coidaGoodStandingValid: true,
  province: 'Western Cape',
};

async function shortlistItem(t: TestApp, cookie: string, reference = REF): Promise<any> {
  const res = await api(t, '/api/shortlist', cookie);
  const body: any = await res.json();
  return (body.items || []).find((i: any) => i.referenceNumber === reference);
}

test("one account's analysis changes only that account's shortlist", async () => {
  const t = await startTestApp({ profileFieldKey: KEY } as any);
  try {
    const a = await signup(t.baseUrl, 'scope-a@test.example');
    const b = await signup(t.baseUrl, 'scope-b@test.example');
    for (const u of [a, b]) {
      const saved = await api(t, '/api/profile', u.cookie, 'POST', PROFILE);
      assert.equal(saved.status, 200);
    }
    t.tenderStore.clear();
    t.tenderStore.set(REF, tender());

    assert.equal((await shortlistItem(t, a.cookie)).verdict, 'unchecked');
    assert.equal((await shortlistItem(t, b.cookie)).verdict, 'unchecked');

    // A runs an analysis that reads the tender's document.
    assert.equal(
      await recordTenderRequirements(t.tenderStore, t.foundation.repos.tenderArchive, REF, a.tenantId, ANALYSED, new Date()),
      true,
    );

    assert.equal((await shortlistItem(t, a.cookie)).verdict, 'ready', 'A can judge the tender they read');
    assert.equal((await shortlistItem(t, b.cookie)).verdict, 'unchecked', "B's verdict is untouched by A's analysis");
  } finally {
    await stopTestApp(t);
  }
});

test("another account's reading is not in the records a caller receives", async () => {
  const t = await startTestApp({ profileFieldKey: KEY } as any);
  try {
    const a = await signup(t.baseUrl, 'scope-rec-a@test.example');
    const b = await signup(t.baseUrl, 'scope-rec-b@test.example');
    t.tenderStore.clear();
    t.tenderStore.set(REF, tender());
    await recordTenderRequirements(t.tenderStore, t.foundation.repos.tenderArchive, REF, a.tenantId, ANALYSED, new Date());

    const raw = await (await fetch(`${t.baseUrl}/api/tenders`, { headers: { cookie: b.cookie } })).text();
    assert.equal(raw.includes(a.tenantId), false, "B never receives A's tenant id");
    assert.equal(raw.includes('requirementsByTenant'), false, 'the readings map is never handed out');
    assert.equal(raw.includes('csdRequired'), false, "B never receives A's checklist");

    // A sees their own reading as the record's checklist, still without the map.
    const aBody: any = await (await fetch(`${t.baseUrl}/api/tenders`, { headers: { cookie: a.cookie } })).json();
    const aRec = aBody.tenders.find((x: any) => x.referenceNumber === REF);
    assert.equal(aRec.extractedComplianceChecklist.csdRequired, true);
    assert.equal(aRec.requirementsByTenant, undefined);
  } finally {
    await stopTestApp(t);
  }
});

test("the morning digest ranks each recipient with their own reading only", async () => {
  const t = await startTestApp({ profileFieldKey: KEY } as any);
  try {
    const a = await signup(t.baseUrl, 'digest-a@test.example');
    const b = await signup(t.baseUrl, 'digest-b@test.example');
    for (const u of [a, b]) {
      await api(t, '/api/profile', u.cookie, 'POST', PROFILE);
      const opted = await api(t, '/api/morning-email', u.cookie, 'POST', { optedIn: true });
      assert.equal(opted.status, 200);
    }
    t.tenderStore.clear();
    t.tenderStore.set(REF, tender());
    await recordTenderRequirements(t.tenderStore, t.foundation.repos.tenderArchive, REF, a.tenantId, ANALYSED, new Date());

    t.mailSender.outbox.length = 0;
    const deps = { ...t.morningDeps, allowlist: ['digest-a@test.example', 'digest-b@test.example'] };
    const r: any = await runMorningDigest(deps);
    assert.equal(r.ran, true);
    assert.equal(r.sent, 2);

    const toA = t.mailSender.outbox.find(m => m.to === 'digest-a@test.example')!;
    const toB = t.mailSender.outbox.find(m => m.to === 'digest-b@test.example')!;
    assert.ok(toA && toB, 'both accounts were sent a digest');
    assert.match(toA.text, /Tender SCOPE\/1/);
    assert.match(toA.text, /Profile matches checks/, "A's own reading is used for A's digest");
    assert.doesNotMatch(toA.text, /Requirements not read yet/);
    assert.match(toB.text, /Requirements not read yet/, "B's digest still says the tender has not been read");
    assert.doesNotMatch(toB.text, /Profile matches checks/);
  } finally {
    await stopTestApp(t);
  }
});
