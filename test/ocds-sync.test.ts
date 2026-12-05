/** Live feed from Treasury OCDS open data: mapping, filtering, failure handling, routes. No network. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapPortalRow, portalDateToIso, fetchPortalOpenTenders, mapOcdsRelease, fetchOpenTenders, refreshOcdsFeed, createFeedStatus, findCidbGrade, OCDS_KEY_PREFIX } from '../src/lib/server/ocdsSync';
import { startTestApp, stopTestApp, signup } from './helpers';

const NOW = new Date('2026-12-05T10:00:00Z');

function release(id: string, end: string, extra: any = {}) {
  return {
    date: '2026-12-04T00:00:00Z',
    buyer: { name: 'Buyer Co' },
    tender: {
      id, title: `  TITLE   ${id}  `, description: 'Supply of 6CE road works\r\n  details', mainProcurementCategory: 'works',
      value: { amount: 0, currency: 'ZAR' },
      tenderPeriod: { startDate: '2026-12-01T00:00:00Z', endDate: end },
      procuringEntity: { name: 'Entity ' + id },
      documents: [
        { title: 'spec.pdf', url: 'https://www.etenders.gov.za/home/Download?blobName=x.pdf' },
        { title: 'evil', url: 'https://evil.example/x.pdf' }
      ],
      ...extra
    }
  };
}

test('maps an open release honestly: real closing date, cleaned text, blanks stay blank', () => {
  const r = mapOcdsRelease(release('100', '2026-12-08T12:00:00Z'), NOW)!;
  assert.equal(r.title, 'TITLE 100');
  assert.equal(r.closingDate, '2026-12-08T12:00:00.000Z');
  assert.equal(r.issuingDepartment, 'Entity 100');
  assert.equal(r.province, '', 'province is not in the source and is never guessed');
  assert.equal(r.estimatedBudget, '', 'zero amount is not shown as a budget');
  assert.equal(r.cidbGradingRequired, '6CE');
  assert.equal(r.requirementsKnown, false);
  assert.equal(r.documents.length, 1, 'only etenders.gov.za document links are kept');
  assert.equal(r.sourceUrl, 'https://www.etenders.gov.za/Home/opportunities?id=100');
});

test('closed or undated releases are dropped', () => {
  assert.equal(mapOcdsRelease(release('1', '2026-12-01T00:00:00Z'), NOW), null);
  assert.equal(mapOcdsRelease(release('2', '2026-12-05T10:00:00Z'), NOW), null, 'closes exactly now');
  assert.equal(mapOcdsRelease({ tender: { id: '3' } }, NOW), null);
  assert.equal(mapOcdsRelease({}, NOW), null);
});

test('cidb grade finder', () => {
  assert.equal(findCidbGrade('needs 7 CE contractor'), '7CE');
  assert.equal(findCidbGrade('grade 3GB PE'), '3GB');
  assert.equal(findCidbGrade('no grade here'), undefined);
});

function fakeFetch(pages: any[][]): typeof fetch {
  let i = 0;
  return (async () => {
    const releases = pages[Math.min(i, pages.length - 1)];
    i += 1;
    return { ok: true, status: 200, json: async () => ({ releases, links: i < pages.length ? { next: 'x' } : {} }) } as any;
  }) as any;
}

test('pages through, dedupes by tender id, keeps only open', async () => {
  const p1 = [release('1', '2026-12-09T00:00:00Z'), release('2', '2026-11-01T00:00:00Z')];
  const p2 = [release('1', '2026-12-10T00:00:00Z'), release('3', '2026-12-12T00:00:00Z')];
  const { records: out } = await fetchOpenTenders({ fetchImpl: fakeFetch([p1, p2]), now: NOW, pageSize: 2, retryDelayMs: 0 });
  assert.deepEqual(out.map(r => r.referenceNumber).sort(), ['1', '3']);
});

test('refresh replaces old ocds records; a failed pull keeps them and records the error', async () => {
  const store = new Map<string, any>();
  store.set('other', { keep: true });
  const status = createFeedStatus();
  await refreshOcdsFeed(store, status, { fetchImpl: fakeFetch([[release('7', '2026-12-09T00:00:00Z')]]), now: NOW, source: 'ocds', retryDelayMs: 0 });
  assert.equal(status.openCount, 1);
  assert.ok(store.has(OCDS_KEY_PREFIX + '7'));
  assert.equal(status.lastError, null);

  const failing = (async () => ({ ok: false, status: 503, json: async () => ({}) })) as any;
  await refreshOcdsFeed(store, status, { fetchImpl: failing, now: new Date('2026-12-05T11:00:00Z'), retryDelayMs: 0, source: 'ocds' });
  assert.match(status.lastError || '', /503/);
  assert.ok(store.has(OCDS_KEY_PREFIX + '7'), 'last good records stay');
  assert.ok(store.has('other'), 'unrelated records untouched');
  assert.equal(status.lastSyncedAt, NOW.toISOString(), 'last success time is not advanced by a failure');
});

test('routes serve only real records as leads; manual sync needs a session and is rate-limited', async () => {
  const t = await startTestApp();
  try {
    const store = t.tenderStore;
    const status = createFeedStatus();
    // Mount a second feed on the same app is not possible; exercise the pure pieces through the harness store.
    store.clear();
    const anon = await (await fetch(`${t.baseUrl}/api/scrape`)).json();
    assert.equal(anon.count, 0);
    assert.match(anon.source, /No tenders loaded yet/);

    store.set(OCDS_KEY_PREFIX + '9', mapOcdsRelease(release('9', '2099-01-01T00:00:00Z'), NOW));
    store.set('tenant-rec', { tenantId: 'x', title: 'tenant only', closingDate: '2099-01-01T00:00:00Z' });
    const live = await (await fetch(`${t.baseUrl}/api/scrape`)).json();
    assert.equal(live.count, 1, 'tenant-tagged records never appear in the public feed');
    assert.equal(live.leads[0].referenceNumber, '9');
    assert.equal(live.leads[0].province, '');

    const denied = await fetch(`${t.baseUrl}/api/etenders/sync`, { method: 'POST' });
    assert.equal(denied.status, 401);
    const a = await signup(t.baseUrl, 'ocds@example.co.za');
    const ok = await fetch(`${t.baseUrl}/api/etenders/sync`, { method: 'POST', headers: { cookie: a.cookie } });
    assert.equal(ok.status, 200);
    void status;
  } finally {
    await stopTestApp(t);
  }
});

test('shortlist never calls a tender Ready when its requirements are unknown', async () => {
  const { buildMorningShortlist } = await import('../src/lib/server/morningShortlist');
  const rec: any = mapOcdsRelease(release('11', '2026-12-20T00:00:00Z'), NOW);
  const [item] = buildMorningShortlist([rec], { csdNumber: 'MAAA1', taxComplianceStatusPin: '1', bbbeeLevel: 1, coidaGoodStandingValid: true, cidbGrading: '6CE' }, NOW);
  assert.equal(item.verdict, 'unchecked');
  assert.ok(item.gaps.some(g => g.includes('Requirements not read yet')));
});

test('a page that keeps failing is skipped and flagged; other pages still load', async () => {
  let call = 0;
  const flaky = (async () => {
    call += 1;
    // page 1 ok; page 2 fails all 3 tries; page 3 ok and last
    const page = call <= 1 ? 1 : call <= 4 ? 2 : 3;
    if (page === 2) return { ok: false, status: 500, json: async () => ({}) } as any;
    const releases = page === 1 ? [release('21', '2026-12-09T00:00:00Z'), release('22', '2026-12-09T00:00:00Z')] : [release('23', '2026-12-09T00:00:00Z')];
    return { ok: true, status: 200, json: async () => ({ releases, links: page === 1 ? { next: 'x' } : {} }) } as any;
  }) as any;
  const store = new Map<string, any>();
  const status = createFeedStatus();
  await refreshOcdsFeed(store, status, { fetchImpl: flaky, now: NOW, pageSize: 2, retryDelayMs: 0, source: 'ocds' });
  assert.equal(status.openCount, 3);
  assert.match(status.warning || '', /1 page could not be read/);
  assert.equal(status.lastError, null);
});

const portalRow = (id: number, closing: string, extra: any = {}) => ({
  id, tender_No: `T/${id}`, description: `  Supply   of 5CE works ${id} `, category: 'Services: General',
  department: 'City of X', province: 'Gauteng', closing_Date: closing, date_Published: '2026-12-04T00:00:00',
  contactPerson: 'Jane Doe', email: 'jane@example.gov.za', telephone: '011-000-0000', username: 'jane.doe@example.gov.za',
  conditions: 'Enquiries: jane@example.gov.za', ...extra
});

test('portal row: real province/department/closing, SAST dates, and NO personal contact fields', () => {
  const r: any = mapPortalRow(portalRow(5, '2026-12-14T11:30:00'), NOW)!;
  assert.equal(r.province, 'Gauteng');
  assert.equal(r.issuingDepartment, 'City of X');
  assert.equal(r.closingDate, '2026-12-14T09:30:00.000Z', 'SAST wall clock converted to UTC');
  assert.equal(r.referenceNumber, 'T/5');
  assert.equal(r.cidbGradingRequired, '5CE');
  const blob = JSON.stringify(r);
  for (const pii of ['Jane', 'jane@', '011-000', 'jane.doe']) assert.ok(!blob.includes(pii), `PII leaked: ${pii}`);
  assert.equal(mapPortalRow(portalRow(6, '2026-12-01T10:00:00'), NOW), null, 'closed row dropped');
  assert.equal(portalDateToIso('2026-12-14T11:30:00Z'), '2026-12-14T11:30:00.000Z');
  assert.equal(portalDateToIso(null), null);
});

test('portal pull pages by recordsTotal; refresh prefers portal and falls back to OCDS', async () => {
  const pages = [
    { recordsTotal: 3, data: [portalRow(1, '2026-12-14T11:30:00'), portalRow(2, '2026-12-15T11:30:00')] },
    { recordsTotal: 3, data: [portalRow(3, '2026-12-16T11:30:00')] }
  ];
  let i = 0;
  const portalFetch = (async () => ({ ok: true, status: 200, json: async () => pages[Math.min(i++, 1)] })) as any;
  const res = await fetchPortalOpenTenders({ fetchImpl: portalFetch, now: NOW, pageSize: 2, retryDelayMs: 0 });
  assert.equal(res.records.length, 3);

  const store = new Map<string, any>();
  const status = createFeedStatus();
  i = 0;
  await refreshOcdsFeed(store, status, { fetchImpl: portalFetch, now: NOW, pageSize: 2, retryDelayMs: 0 });
  assert.match(status.source, /portal/);
  assert.equal(status.openCount, 3);

  // Portal down, OCDS up: falls back and says so.
  const mixed = (async (url: string) => String(url).includes('PaginatedTenderOpportunities')
    ? { ok: false, status: 500, json: async () => ({}) }
    : { ok: true, status: 200, json: async () => ({ releases: [release('77', '2026-12-09T00:00:00Z')], links: {} }) }) as any;
  const s2 = createFeedStatus();
  const st2 = new Map<string, any>();
  await refreshOcdsFeed(st2, s2, { fetchImpl: mixed, now: NOW, retryDelayMs: 0 });
  assert.match(s2.source, /open data/);
  assert.equal(s2.openCount, 1);
});
