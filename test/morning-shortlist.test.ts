/** Morning shortlist: pure ranker units + the /api/shortlist session boundary. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMorningShortlist, cidbQualifies, cidbGradeDigits } from '../src/lib/server/morningShortlist';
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

test('cidb grade parsing and qualification', () => {
  assert.deepEqual(cidbGradeDigits('7CE (or 6CE PE Potentially Emerging)'), [7, 6]);
  assert.deepEqual(cidbGradeDigits('1ME or 2ME (Mechanical Engineering)'), [1, 2]);
  assert.deepEqual(cidbGradeDigits(undefined), []);
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '6CE'), true);
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '7CE'), true);
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '5GB'), true, 'higher capability qualifies');
  assert.equal(cidbQualifies('7CE (or 6CE PE)', '8CE'), false);
  assert.equal(cidbQualifies('7CE (or 6CE PE)', ''), false);
  assert.equal(cidbQualifies(undefined, '6CE'), true, 'no requirement never blocks');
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
  // Profile holds 6CE, so a '5CE' bar is one CIDB gap: close.
  const close = tender({ referenceNumber: 'TEST/CLOSE', cidbGradingRequired: '5CE' });
  // CIDB gap plus a province mismatch: gaps.
  const gaps = tender({ referenceNumber: 'TEST/GAPS', cidbGradingRequired: '5CE', province: 'Eastern Cape' });
  const items = buildMorningShortlist([gaps, closed, close, ready], FULL_PROFILE, NOW);
  assert.ok(!items.some(i => i.referenceNumber === 'TEST/CLOSED'), 'closed tender excluded');
  assert.deepEqual(items.map(i => i.referenceNumber), ['TEST/READY', 'TEST/CLOSE', 'TEST/GAPS']);

  const later = tender({ referenceNumber: 'TEST/LATER', closingDate: '2026-12-25T10:00:00.000Z' });
  const sooner = tender({ referenceNumber: 'TEST/SOONER', closingDate: '2026-12-08T10:00:00.000Z' });
  const ordered = buildMorningShortlist([later, sooner], FULL_PROFILE, NOW);
  assert.equal(ordered[0].referenceNumber, 'TEST/SOONER', 'same verdict: soonest closing first');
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
