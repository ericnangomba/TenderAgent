/** Morning shortlist: pure ranker units + the /api/shortlist session boundary. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMorningShortlist, cidbQualifies, parseCidbGradings } from '../src/lib/server/morningShortlist';
import { startTestApp, stopTestApp, signup } from './helpers';

const NOW = new Date('2026-12-05T10:00:00.000Z');

function tender(overrides: Record<string, any> = {}): any {
  return {
    title: 'Supply of laptops',
    referenceNumber: 'TEST/001',
    issuingDepartment: 'Test Department',
    closingDate: '2026-12-20T10:00:00.000Z',
    province: 'Western Cape',
    category: 'ICT & Technology',
    cidbGradingRequired: undefined,
    estimatedBudget: 'R1.2m',
    extractedComplianceChecklist: {
      csdRequired: true,
      sarsPinRequired: true,
      bbbeeRequired: true,
      coidaRequired: false,
      additionalDocuments: []
    },
    ...overrides
  };
}

const FULL_PROFILE = {
  csdNumber: 'MAAA0123456',
  taxComplianceStatusPin: '1234567890',
  bbbeeLevel: 2,
  coidaGoodStandingValid: true,
  cidbGrading: '6CE',
  province: 'Western Cape'
};

test('cidb parsing keeps grade, class and PE status apart', () => {
  assert.deepEqual(parseCidbGradings('7CE (or 6CE PE Potentially Emerging)'), [
    { grade: 7, className: 'CE', pe: false },
    { grade: 6, className: 'CE', pe: true }
  ]);
  assert.deepEqual(parseCidbGradings('1ME or 2ME (Mechanical Engineering)'), [
    { grade: 1, className: 'ME', pe: false },
    { grade: 2, className: 'ME', pe: false }
  ]);
  assert.deepEqual(parseCidbGradings('4GBPE'), [{ grade: 4, className: 'GB', pe: true }]);
  assert.deepEqual(parseCidbGradings('grade 3 EB works'), [{ grade: 3, className: 'EB', pe: false }]);
  assert.deepEqual(parseCidbGradings(undefined), []);
});

test('cidb matching: same class only, and a higher grade clears a lower requirement', () => {
  // Within CE, 7CE accepts its own grade or higher (grade 9 is the highest).
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '7CE'), true);
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '8CE'), true, 'a higher grade meets a lower requirement');
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '9CE'), true);
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '6CE'), false, 'a plain 6CE is below 7CE and holds no PE uplift');
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '5CE'), false, 'two grades below the bar');
  assert.equal(cidbQualifies('7CE', '6CE'), false, 'a plain 6CE cannot bid a 7CE tender');

  // A different class of works is a different register, whatever the grade.
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '5GB'), false, 'GB does not clear a CE requirement');
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '9GB'), false, 'even a top GB grade cannot bid CE work');
  assert.equal(cidbQualifies('3GB', '4GB'), true);
  assert.equal(cidbQualifies('3GB', '2GB'), false);
  assert.equal(cidbQualifies('3EB', '3EB'), true);

  // The PE uplift applies only where the tender offers it.
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '6CEPE'), true);
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '6CE PE'), true);
  assert.equal(cidbQualifies('7CE', '6CE PE'), false, 'a 7CE tender did not offer the PE route');
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '5CE PE'), false, 'the advertised lower grade is already the PE allowance');
  assert.equal(cidbQualifies('refer to annex', '9CE'), false, 'an unreadable requirement is not an automatic pass');

  // Nothing to check, or nothing held.
  assert.equal(cidbQualifies(undefined, '6CE'), true, 'no requirement never blocks');
  assert.equal(cidbQualifies('7CE (or 6CE PE)', ''), false);
  assert.equal(cidbQualifies('7CE (or 6CE PE)', 'not a grading'), false);
});

test('the shortlist never clears a requirement in the wrong class, and takes a higher grade', () => {
  const needs7CE = tender({ referenceNumber: 'TEST/7CE', cidbGradingRequired: '7CE' });

  const [wrongClass] = buildMorningShortlist([needs7CE], { ...FULL_PROFILE, cidbGrading: '9GB' }, NOW);
  assert.equal(wrongClass.verdict, 'close', 'one gap: the class');
  assert.ok(wrongClass.gaps.some(g => g.includes('different class of works')), 'a 9GB must not clear a 7CE tender, and the class mismatch is named');

  const [higherGrade] = buildMorningShortlist([needs7CE], { ...FULL_PROFILE, cidbGrading: '8CE' }, NOW);
  assert.equal(higherGrade.verdict, 'ready', 'an 8CE must clear a 7CE tender');
  assert.ok(higherGrade.met.some(m => m.includes('8CE') && m.includes('7CE')));
});

test('unverified conditions never get a green profile match', () => {
  const checks = [
    [{ compulsoryBriefing: true }, 'Compulsory briefing'],
    [{ subcontracting30Percent: true }, 'Subcontracting'],
    [{ additionalDocuments: ['  Signed pricing schedule ', 'Signed pricing schedule', ''] }, 'confirm 1 identified item'],
  ] as const;
  for (const [extractedComplianceChecklist, evidence] of checks) {
    const [item] = buildMorningShortlist([tender({ extractedComplianceChecklist })], FULL_PROFILE, NOW);
    assert.equal(item.manualReview, true);
    assert.equal(item.verdict, 'close');
    assert.equal(item.review.filter(v => v.toLowerCase().includes(evidence.toLowerCase())).length, 1);
  }
});

test('PE grade is only a conditional match and an unreadable grade needs review', () => {
  const needsPe = tender({ cidbGradingRequired: '7CE or 6CE PE' });
  const unreadable = tender({ cidbGradingRequired: 'See attached tender data' });
  const [conditional] = buildMorningShortlist([needsPe], { ...FULL_PROFILE, cidbGrading: '6CE PE' }, NOW);
  assert.equal(conditional.manualReview, true);
  assert.match(conditional.review[0], /confirm the buyer’s conditions/i);
  const [standard] = buildMorningShortlist([needsPe], { ...FULL_PROFILE, cidbGrading: '7CE' }, NOW);
  assert.equal(standard.verdict, 'ready');
  const [unknown] = buildMorningShortlist([unreadable], FULL_PROFILE, NOW);
  assert.equal(unknown.manualReview, true);
  assert.match(unknown.review[0], /grading could not be read/i);
});

test('full profile ranks ready with evidence for every met requirement', () => {
  const [item] = buildMorningShortlist([tender()], FULL_PROFILE, NOW);
  assert.equal(item.verdict, 'ready');
  assert.equal(item.gapCount, 0);
  assert.equal(item.daysToClose, 15);
  assert.ok(item.met.some(m => m.includes('CSD')));
  assert.ok(item.met.some(m => m.includes('Same province')));
});

test('gaps are evidence: what the tender asks vs what the profile holds', () => {
  const [item] = buildMorningShortlist([tender()], { province: 'Gauteng' }, NOW);
  assert.equal(item.verdict, 'gaps');
  assert.ok(item.gaps.some(g => g.includes('CSD registration') && g.includes('profile has no CSD number')));
  assert.ok(item.gaps.some(g => g.includes('SARS Tax Compliance Status PIN')));
  assert.ok(item.gaps.some(g => g.includes('B-BBEE')));
  assert.ok(item.gaps.some(g => g.includes('Gauteng')), 'province mismatch is stated');
  assert.ok(item.score >= 0 && item.score <= 1);
});

test('one gap is close; saved-but-undecryptable PIN still counts as on file', () => {
  const profile = { ...FULL_PROFILE, taxComplianceStatusPin: '', taxComplianceStatusPinUnavailable: true, csdNumber: '' };
  const [item] = buildMorningShortlist([tender()], profile, NOW);
  assert.equal(item.verdict, 'close');
  assert.equal(item.gapCount, 1);
  assert.ok(item.gaps[0].includes('CSD'));
});

test('closed tenders are excluded; verdicts sort ready, close, gaps, then soonest', () => {
  const closed = tender({ referenceNumber: 'TEST/CLOSED', closingDate: '2026-12-01T10:00:00.000Z' });
  const ready = tender({ referenceNumber: 'TEST/READY' });
  // Profile holds 6CE, so an 8CE bar is one CIDB gap: close.
  const close = tender({ referenceNumber: 'TEST/CLOSE', cidbGradingRequired: '8CE' });
  // CIDB gap plus a province mismatch: gaps.
  const gaps = tender({ referenceNumber: 'TEST/GAPS', cidbGradingRequired: '8CE', province: 'Eastern Cape' });
  const items = buildMorningShortlist([gaps, closed, close, ready], FULL_PROFILE, NOW);
  assert.ok(!items.some(i => i.referenceNumber === 'TEST/CLOSED'), 'closed tender excluded');
  assert.deepEqual(items.map(i => i.referenceNumber), ['TEST/READY', 'TEST/CLOSE', 'TEST/GAPS']);

  const later = tender({ referenceNumber: 'TEST/LATER', closingDate: '2026-12-25T10:00:00.000Z' });
  const sooner = tender({ referenceNumber: 'TEST/SOONER', closingDate: '2026-12-08T10:00:00.000Z' });
  const ordered = buildMorningShortlist([later, sooner], FULL_PROFILE, NOW);
  assert.equal(ordered[0].referenceNumber, 'TEST/SOONER', 'same verdict: soonest closing first');
});

test('a tender leaves the shortlist at its closing moment, not 24 hours later', () => {
  const closingSoon = tender({ referenceNumber: 'TEST/SOON', closingDate: '2026-12-05T10:30:00.000Z' });
  const closedAnHourAgo = tender({ referenceNumber: 'TEST/CLOSED-1H', closingDate: '2026-12-05T09:00:00.000Z' });
  const closedLastNight = tender({ referenceNumber: 'TEST/CLOSED-23H', closingDate: '2026-12-04T11:00:00.000Z' });
  const closingRightNow = tender({ referenceNumber: 'TEST/NOW', closingDate: NOW.toISOString() });
  const items = buildMorningShortlist([closedLastNight, closingSoon, closedAnHourAgo, closingRightNow], FULL_PROFILE, NOW);
  assert.deepEqual(items.map(i => i.referenceNumber), ['TEST/SOON'], 'only the tender still open is listed');
  assert.equal(items[0].daysToClose, 0, 'closing today reads as today, not 1 day');
});

test('the closing day is counted in SAST, not UTC', () => {
  // 00:30 on Sunday 6 December in Johannesburg (22:30Z on Saturday).
  const justAfterMidnight = new Date('2026-12-05T22:30:00.000Z');
  const closesSundayMorning = tender({ referenceNumber: 'TEST/SAST', closingDate: '2026-12-06T09:00:00.000Z' }); // 11:00 SAST Sunday
  const [item] = buildMorningShortlist([closesSundayMorning], FULL_PROFILE, justAfterMidnight);
  assert.equal(item.daysToClose, 0, 'same SAST day: it closes today');
});

test('a bare closing date means the end of that day in SAST', () => {
  const dateOnly = tender({ referenceNumber: 'TEST/DATE-ONLY', closingDate: '2026-12-06' });
  const lateOnTheDay = new Date('2026-12-06T20:00:00.000Z'); // 22:00 SAST on 6 Dec
  assert.equal(buildMorningShortlist([dateOnly], FULL_PROFILE, lateOnTheDay).length, 1, 'still open late on its closing day');
  const afterMidnight = new Date('2026-12-06T22:30:00.000Z'); // 00:30 SAST on 7 Dec
  assert.equal(buildMorningShortlist([dateOnly], FULL_PROFILE, afterMidnight).length, 0, 'gone once the SAST day is over');
});

test('anonymous GET /api/shortlist is denied in every mode', async () => {
  const t = await startTestApp();
  try {
    const r = await fetch(`${t.baseUrl}/api/shortlist`);
    assert.equal(r.status, 401);
    assert.equal((await r.json())?.error, 'authentication_required');
  } finally {
    await stopTestApp(t);
  }
});

test('GET /api/shortlist ranks the tenant-visible feed against the saved profile', async () => {
  const t = await startTestApp();
  try {
    const a = await signup(t.baseUrl, 'shortlist-a@example.co.za');

    // Seed one open tender (fixtures all closed before this test's clock).
    t.tenderStore.set('TEST/OPEN', tender({ referenceNumber: 'TEST/OPEN', closingDate: '2099-12-20T10:00:00.000Z' }));

    // No profile saved: every requirement is a gap, nothing leaks, route still answers.
    let r = await fetch(`${t.baseUrl}/api/shortlist`, { headers: { cookie: a.cookie } });
    assert.equal(r.status, 200);
    let body = await r.json();
    assert.equal(body.success, true);
    const unprofiled = body.items.find((i: any) => i.referenceNumber === 'TEST/OPEN');
    assert.ok(unprofiled, 'open public tender must appear');
    assert.equal(unprofiled.verdict, 'gaps');

    // Save a full profile; the same tender now ranks ready.
    const pr = await fetch(`${t.baseUrl}/api/profile`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: a.cookie },
      body: JSON.stringify(FULL_PROFILE)
    });
    assert.equal(pr.status, 200);

    r = await fetch(`${t.baseUrl}/api/shortlist`, { headers: { cookie: a.cookie } });
    body = await r.json();
    const profiled = body.items.find((i: any) => i.referenceNumber === 'TEST/OPEN');
    assert.equal(profiled.verdict, 'ready');
    assert.equal(profiled.gapCount, 0);
    assert.ok(body.generatedAt, 'response stamps when the ranking was computed');
  } finally {
    await stopTestApp(t);
  }
});

test('a fresh server feed holds no fixture tenders: the shortlist is honestly empty', async () => {
  const t = await startTestApp();
  try {
    t.tenderStore.clear();
    const a = await signup(t.baseUrl, 'empty-feed@example.co.za');
    const r = await fetch(`${t.baseUrl}/api/shortlist`, { headers: { cookie: a.cookie } });
    const body = await r.json();
    assert.equal(body.count, 0);
    assert.deepEqual(body.items, []);
    await fetch(`${t.baseUrl}/api/etenders/sync`, { method: 'POST', headers: { cookie: a.cookie } });
    assert.equal(t.tenderStore.size, 0);
  } finally {
    await stopTestApp(t);
  }
});
