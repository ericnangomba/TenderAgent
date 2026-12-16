/**
 * The release check Eric asked for before a one-SMME pilot.
 *
 * Five questions, all answered with synthetic tenders and synthetic accounts
 * inside the test app: nothing here touches the live feed, a real customer
 * account, or sends mail anywhere but the test outbox.
 *
 *   1. a known match reads "Profile matches checks"
 *   2. a CIDB class mismatch never passes, and a higher grade does
 *   3. a recently closed tender is off the shortlist at the closing instant
 *   4. the shortlist and the morning email say the same thing for one account
 *   5. two accounts keep their own results
 *
 * The same five are re-run against the live backend after a redeploy; this file
 * is the synthetic half, and the half that must pass before that deploy.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup, type TestApp } from './helpers';
import { buildMorningShortlist, cidbQualifies } from '../src/lib/server/morningShortlist';
import { noticeTypeOf } from '../src/lib/server/ocdsSync';
import { recordTenderRequirements } from '../src/lib/server/tenderRequirements';
import { runMorningDigest } from '../src/lib/server/morningEmail';

const KEY = 'k'.repeat(64);
const NOW = new Date('2026-12-16T08:00:00Z'); // 10:00 SAST

const PROFILE_FULL = {
  csdNumber: 'MAAA0123456',
  taxComplianceStatusPin: '1234567890',
  bbbeeLevel: 2,
  coidaGoodStandingValid: true,
  province: 'Western Cape',
};

/** A synthetic public tender, shaped like a real feed record. */
function tender(ref: string, over: Record<string, any> = {}): any {
  return {
    referenceNumber: ref,
    title: `Synthetic tender ${ref}`,
    closingDate: '2099-01-01T10:00:00Z',
    issuingDepartment: 'Synthetic Department',
    province: 'Western Cape',
    category: 'ICT & Technology',
    estimatedBudget: '',
    rawTextExcerpt: 'Synthetic tender for the release check',
    sourceUrl: 'https://example.invalid/synthetic',
    documents: [],
    requirementsKnown: false,
    ...over,
  };
}

const api = (t: TestApp, path: string, cookie: string, method = 'GET', body?: any) =>
  fetch(`${t.baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', cookie, origin: t.baseUrl },
    body: body ? JSON.stringify(body) : undefined,
  });

async function shortlist(t: TestApp, cookie: string): Promise<any[]> {
  const body: any = await (await api(t, '/api/shortlist', cookie)).json();
  return body.items || [];
}

/** The verdict label the morning email prints for each tender, by reference. */
function digestLabels(text: string): Map<string, string> {
  const labels = new Map<string, string>();
  const lines = text.split('\n');
  let current: string | null = null;
  for (const line of lines) {
    const head = /^\d+\.\s+(.*)$/.exec(line);
    if (head) { current = head[1].trim(); continue; }
    if (!current) continue;
    const verdict = /^\s{3}(Profile matches checks|Manual review|Close, a few gaps|Has gaps|Requirements not read yet)/.exec(line);
    if (verdict) { labels.set(current, verdict[1]); current = null; }
  }
  return labels;
}

const SHORTLIST_LABEL: Record<string, string> = {
  ready: 'Profile matches checks',
  close: 'Close, a few gaps',
  gaps: 'Has gaps',
  unchecked: 'Requirements not read yet',
};

test('check 1: a known match reads Profile matches checks', async () => {
  const t = await startTestApp({ profileFieldKey: KEY } as any);
  try {
    const a = await signup(t.baseUrl, 'rc-match@test.example');
    await api(t, '/api/profile', a.cookie, 'POST', { ...PROFILE_FULL, cidbGrading: '7CE' });
    t.tenderStore.clear();
    t.tenderStore.set('RC/MATCH/1', tender('RC/MATCH/1', { cidbGradingRequired: '7CE' }));

    // The analysis that reads the tender's own document.
    await recordTenderRequirements(t.tenderStore, t.foundation.repos.tenderArchive, 'RC/MATCH/1', a.tenantId, {
      extractedComplianceChecklist: { csdRequired: true, sarsPinRequired: true, bbbeeRequired: true, coidaRequired: false, additionalDocuments: [] },
    }, new Date());

    const [item] = await shortlist(t, a.cookie);
    assert.equal(item.verdict, 'ready', 'a profile that meets every requirement is ready');
    assert.equal(item.gapCount, 0);
    assert.ok(item.met.some((m: string) => /CSD registration on file/.test(m)));
    assert.ok(item.met.some((m: string) => /7CE/.test(m)), 'the CIDB match is stated as evidence');
  } finally {
    await stopTestApp(t);
  }
});

test('check 2: a CIDB class mismatch never passes, and a higher grade does', async () => {
  // The class of works rule, at its source.
  assert.equal(cidbQualifies('7CE', '5GB'), false, 'a 5GB never clears a 7CE requirement');
  assert.equal(cidbQualifies('7CE', '9GB'), false, 'no GB grade clears CE, however high');
  assert.equal(cidbQualifies('7CE', '8CE'), true, 'a higher grade in the same class clears it');
  assert.equal(cidbQualifies('7CE', '7CE'), true);
  assert.equal(cidbQualifies('7CE', '6CE'), false, 'a lower grade in the same class does not');

  // And the same through the shortlist a person actually reads.
  const base = tender('RC/CIDB/1', { cidbGradingRequired: '7CE' });
  const reading = { extractedComplianceChecklist: { csdRequired: true } };
  const withReading = { ...base, ...reading };
  const profile5GB = { ...PROFILE_FULL, cidbGrading: '5GB' };
  const profile8CE = { ...PROFILE_FULL, cidbGrading: '8CE' };

  const mismatch = buildMorningShortlist([withReading], profile5GB, NOW)[0];
  assert.notEqual(mismatch.verdict, 'ready', '5GB against 7CE is never ready');
  assert.ok(mismatch.gaps.some((g: string) => /different class of works/.test(g)), 'the reason names the class of works');
  assert.equal(mismatch.verdict, 'close', 'one gap of one requirement reads as "Close, a few gaps"');

  // Two gaps, so the verdict is the harder one, and the CIDB reason is still there.
  const twoGaps = buildMorningShortlist(
    [{ ...base, extractedComplianceChecklist: { csdRequired: true, sarsPinRequired: true } }],
    { ...PROFILE_FULL, csdNumber: '', taxComplianceStatusPin: '', cidbGrading: '5GB' },
    NOW,
  )[0];
  assert.equal(twoGaps.verdict, 'gaps');
  assert.ok(twoGaps.gaps.some((g: string) => /different class of works/.test(g)));

  const higher = buildMorningShortlist([withReading], profile8CE, NOW)[0];
  assert.equal(higher.verdict, 'ready', '8CE against 7CE is a match');
  assert.ok(higher.met.some((m: string) => /8CE meets the required 7CE/.test(m)));
});

test('check 3: a recently closed tender is off the shortlist at the closing instant', async () => {
  const t = await startTestApp({ profileFieldKey: KEY } as any);
  try {
    const a = await signup(t.baseUrl, 'rc-closed@test.example');
    await api(t, '/api/profile', a.cookie, 'POST', PROFILE_FULL);
    t.tenderStore.clear();
    // One closed a second ago, one closing a second from now.
    const justClosed = new Date(Date.now() - 1000).toISOString();
    const stillOpen = new Date(Date.now() + 60_000).toISOString();
    t.tenderStore.set('RC/CLOSED/1', tender('RC/CLOSED/1', { closingDate: justClosed }));
    t.tenderStore.set('RC/OPEN/1', tender('RC/OPEN/1', { closingDate: stillOpen }));

    const items = await shortlist(t, a.cookie);
    const refs = items.map((i: any) => i.referenceNumber);
    assert.equal(refs.includes('RC/CLOSED/1'), false, 'a tender that has closed is not shortlisted');
    assert.equal(refs.includes('RC/OPEN/1'), true, 'a tender that is still open is');

    // The boundary itself: at the closing moment the tender is already gone.
    const atClosing = buildMorningShortlist([tender('RC/EDGE/1', { closingDate: NOW.toISOString() })], PROFILE_FULL as any, NOW);
    assert.equal(atClosing.length, 0, 'the closing instant itself is closed, not open');
  } finally {
    await stopTestApp(t);
  }
});

test('check 4: the shortlist and the morning email agree for the same account', async () => {
  const t = await startTestApp({ profileFieldKey: KEY } as any);
  try {
    const a = await signup(t.baseUrl, 'rc-parity@test.example');
    await api(t, '/api/profile', a.cookie, 'POST', { ...PROFILE_FULL, cidbGrading: '7CE' });
    await api(t, '/api/morning-email', a.cookie, 'POST', { optedIn: true });

    t.tenderStore.clear();
    const read = tender('RC/PARITY/READ', { cidbGradingRequired: '7CE' });
    const unread = tender('RC/PARITY/UNREAD');
    const manual = tender('RC/PARITY/MANUAL');
    t.tenderStore.set('RC/PARITY/MANUAL', manual);
    t.tenderStore.set('RC/PARITY/READ', read);
    t.tenderStore.set('RC/PARITY/UNREAD', unread);
    await recordTenderRequirements(t.tenderStore, t.foundation.repos.tenderArchive, 'RC/PARITY/READ', a.tenantId, {
      extractedComplianceChecklist: { csdRequired: true, sarsPinRequired: true, bbbeeRequired: true, coidaRequired: false, additionalDocuments: [] },
    }, new Date());

    await recordTenderRequirements(t.tenderStore, t.foundation.repos.tenderArchive, 'RC/PARITY/MANUAL', a.tenantId, {
      extractedComplianceChecklist: {
        csdRequired: true, compulsoryBriefing: true,
        subcontracting30Percent: true, additionalDocuments: ['Signed pricing schedule']
      },
    }, new Date());

    // Same feed snapshot for both reads: the store is not synced or changed
    // between the two calls, and both seeded tenders close in 2099, so no
    // closing instant can fall between them and make a real match look like a
    // mismatch. The digest takes its own clock reading a few milliseconds
    // after the shortlist route does; with these closing dates that cannot
    // change the set either side sees.
    const statusBefore = { ...t.morningDeps.status };
    const items = await shortlist(t, a.cookie);
    t.mailSender.outbox.length = 0;
    const r: any = await runMorningDigest({ ...t.morningDeps, allowlist: ['rc-parity@test.example'] });
    assert.equal(r.ran, true);
    assert.equal(t.mailSender.outbox.length, 1);
    const labels = digestLabels(t.mailSender.outbox[0].text);

    assert.equal(t.morningDeps.status.lastSyncedAt, statusBefore.lastSyncedAt, 'no sync happened between the two reads');
    assert.deepEqual(
      [...labels.keys()].sort(),
      items.map((i: any) => i.title.trim()).sort(),
      'the list and the email cover exactly the same tenders from the same snapshot',
    );
    for (const item of items) {
      const title = item.title.trim();
      assert.equal(labels.get(title), item.manualReview ? 'Manual review' : SHORTLIST_LABEL[item.verdict], `${title} reads the same in the list and the email`);
    }
    assert.equal(labels.get(read.title.trim()), 'Profile matches checks');
    assert.equal(labels.get(unread.title.trim()), 'Requirements not read yet');
    assert.equal(labels.get(manual.title.trim()), 'Manual review');
    const manualItem = items.find((item: any) => item.referenceNumber === manual.referenceNumber);
    assert.equal(manualItem.verdict, 'close');
    assert.ok(manualItem.review.some((gap: string) => gap.includes('confirm 1 identified item')));
    assert.match(t.mailSender.outbox[0].text, /Manual review: Tender requires a compulsory briefing/);
    assert.doesNotMatch(t.mailSender.outbox[0].text, /Signed pricing schedule/);
  } finally {
    await stopTestApp(t);
  }
});

test('check 5: two accounts keep their own results', async () => {
  const t = await startTestApp({ profileFieldKey: KEY } as any);
  try {
    const a = await signup(t.baseUrl, 'rc-acct-a@test.example');
    const b = await signup(t.baseUrl, 'rc-acct-b@test.example');
    for (const u of [a, b]) {
      await api(t, '/api/profile', u.cookie, 'POST', { ...PROFILE_FULL, cidbGrading: '7CE' });
      await api(t, '/api/morning-email', u.cookie, 'POST', { optedIn: true });
    }
    t.tenderStore.clear();
    t.tenderStore.set('RC/SHARED/1', tender('RC/SHARED/1', { cidbGradingRequired: '7CE' }));
    await recordTenderRequirements(t.tenderStore, t.foundation.repos.tenderArchive, 'RC/SHARED/1', a.tenantId, {
      extractedComplianceChecklist: { csdRequired: true, sarsPinRequired: true, bbbeeRequired: true, coidaRequired: false, additionalDocuments: [] },
    }, new Date());

    assert.equal((await shortlist(t, a.cookie))[0].verdict, 'ready', "A judges the tender A read");
    assert.equal((await shortlist(t, b.cookie))[0].verdict, 'unchecked', "B's list is untouched by A's analysis");

    t.mailSender.outbox.length = 0;
    await runMorningDigest({ ...t.morningDeps, allowlist: ['rc-acct-a@test.example', 'rc-acct-b@test.example'] });
    const toA = t.mailSender.outbox.find(m => m.to === 'rc-acct-a@test.example')!;
    const toB = t.mailSender.outbox.find(m => m.to === 'rc-acct-b@test.example')!;
    assert.ok(toA && toB);
    assert.match(toA.text, /Profile matches checks/);
    assert.doesNotMatch(toA.text, /Requirements not read yet/);
    assert.match(toB.text, /Requirements not read yet/, "B's email says the tender has not been read");
    assert.doesNotMatch(toB.text, /Profile matches checks/);
    assert.equal(toB.text.includes(a.tenantId), false, "B's mail never carries A's account id");
  } finally {
    await stopTestApp(t);
  }
});

test('check 6: a cancellation notice is never a lead, and a genuine tender still is', async () => {
  const t = await startTestApp({ profileFieldKey: KEY } as any);
  try {
    const a = await signup(t.baseUrl, 'rc-notice@test.example');
    await api(t, '/api/profile', a.cookie, 'POST', PROFILE_FULL);
    await api(t, '/api/morning-email', a.cookie, 'POST', { optedIn: true });

    // The exact Eskom notice that reached a real digest on 16 Dec.
    const eskom = 'Cancellation of Supply and delivery of Capex Modular Building and facilities at various Power Stations';
    assert.equal(noticeTypeOf(eskom), 'cancellation');
    assert.equal(noticeTypeOf('Supply and Delivery of PPE.'), null, 'a genuine tender stays eligible');
    assert.equal(noticeTypeOf('Addendum 2: extension of closing date'), null, 'an ordinary addendum is not a cancellation');

    t.tenderStore.clear();
    t.tenderStore.set('E0526BMSERIC', tender('E0526BMSERIC', {
      title: eskom,
      issuingDepartment: 'ESKOM',
      closingDate: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
      noticeType: 'cancellation',
    }));
    t.tenderStore.set('GENUINE/PPE', tender('GENUINE/PPE', {
      title: 'Supply and Delivery of PPE.',
      closingDate: new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString(),
    }));

    // Discovery: visible, marked, not counted open.
    const scrape: any = await (await fetch(`${t.baseUrl}/api/scrape`)).json();
    const noticeLead = scrape.leads.find((l: any) => l.referenceNumber === 'E0526BMSERIC');
    assert.ok(noticeLead, 'the notice stays visible for reference');
    assert.equal(noticeLead.opportunity, false);
    assert.equal(scrape.openCount, 1, 'only the genuine tender counts as open');

    // Shortlist: gone.
    const items = await shortlist(t, a.cookie);
    assert.deepEqual(items.map((i: any) => i.referenceNumber), ['GENUINE/PPE']);

    // Digest: gone, and the count says one.
    t.mailSender.outbox.length = 0;
    await runMorningDigest({ ...t.morningDeps, allowlist: ['rc-notice@test.example'] });
    const mail = t.mailSender.outbox[0];
    assert.ok(mail, 'a digest still goes out for the genuine tender');
    assert.equal(mail.text.includes('E0526BMSERIC'), false, 'the cancellation is not in the email');
    assert.match(mail.text, /1 open tender matched/);
  } finally {
    await stopTestApp(t);
  }
});
