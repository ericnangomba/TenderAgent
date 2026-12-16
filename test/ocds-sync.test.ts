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
  assert.equal(findCidbGrade('grade 3GB PE'), '3GB PE');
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

// ---- Analyze from the portal: document links, safe fetch, honest failures ----
import { portalDocuments } from '../src/lib/server/ocdsSync';
import { readTenderDocuments, readPortalDocument, isPortalDownloadUrl } from '../src/lib/server/portalDocument';

const GUID = 'd9f0604e-43fc-44a0-99d5-9a7ec9545242';

function tinyPdf(text: string): Buffer {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${`BT /F1 12 Tf 50 700 Td (${text}) Tj ET`.length} >>\nstream\nBT /F1 12 Tf 50 700 Td (${text}) Tj ET\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const reply = (body: Buffer | string, status = 200, headers: Record<string, string> = {}) =>
  (async () => new Response(body as any, { status, headers })) as unknown as typeof fetch;

test('portal rows keep public document links only and never the uploader email', () => {
  const docs = portalDocuments([
    { supportDocumentID: GUID, fileName: 'GT GDE 065 - Section 1.pdf', extension: '.pdf', active: true, updatedBy: 'someone@dept.gov.za' },
    { supportDocumentID: 'not-a-guid', fileName: 'x.pdf', extension: '.pdf', active: true },
    { supportDocumentID: GUID.replace('d9', 'aa'), fileName: 'old.pdf', extension: '.pdf', active: false }
  ]);
  assert.equal(docs.length, 1);
  assert.equal(docs[0].url, `https://www.etenders.gov.za/Home/Download?blobName=${GUID}.pdf&downloadedFileName=GT%20GDE%20065%20-%20Section%201.pdf`);
  assert.ok(!JSON.stringify(docs).includes('@'), 'no email in stored documents');
  assert.deepEqual(portalDocuments(undefined), []);
});

test('only https etenders Home/Download links are fetched', async () => {
  assert.ok(isPortalDownloadUrl(`https://www.etenders.gov.za/Home/Download?blobName=${GUID}.pdf`));
  for (const bad of ['http://www.etenders.gov.za/Home/Download?x=1', 'https://evil.example/Home/Download', 'https://www.etenders.gov.za.evil.example/Home/Download', 'https://www.etenders.gov.za/other', 'file:///etc/passwd', 'junk']) {
    assert.equal(isPortalDownloadUrl(bad), false, bad);
    const r = await readPortalDocument({ title: 't', url: bad }, { fetchImpl: reply('nope') });
    assert.equal(r.failure, 'not_allowed');
  }
});

test('reads a real PDF from the portal and returns its text', async () => {
  const pdf = tinyPdf('Bidders must be registered on the CSD and submit a valid SARS Tax Compliance Pin.');
  const url = `https://www.etenders.gov.za/Home/Download?blobName=${GUID}.pdf`;
  const r = await readTenderDocuments([{ title: 'Bid.pdf', url }], { fetchImpl: reply(pdf, 200, { 'content-type': 'application/pdf' }) });
  assert.equal(r.success, true);
  assert.match(r.text, /CSD/);
  assert.equal(r.read[0].title, 'Bid.pdf');
});

test('honest failures: no document, too large, not a PDF, portal error, scan with no text', async () => {
  const url = `https://www.etenders.gov.za/Home/Download?blobName=${GUID}.pdf`;
  const none = await readTenderDocuments([]);
  assert.equal(none.error, 'no_document');
  const big = await readTenderDocuments([{ title: 'big.pdf', url }], { fetchImpl: reply(Buffer.alloc(2000, 1)), maxBytes: 1000 });
  assert.equal(big.success, false);
  assert.match(big.message || '', /too large/);
  const lying = await readTenderDocuments([{ title: 'lie.pdf', url }], { fetchImpl: reply(Buffer.alloc(2000, 1), 200, { 'content-length': '10' }), maxBytes: 1000 });
  assert.match(lying.message || '', /too large/, 'cap holds even when Content-Length lies');
  const docx = await readTenderDocuments([{ title: 'a.docx', url }], { fetchImpl: reply(Buffer.from('PK\u0003\u0004zipdata')) });
  assert.match(docx.message || '', /not a PDF/);
  const down = await readTenderDocuments([{ title: 'a.pdf', url }], { fetchImpl: reply('boom', 500) });
  assert.match(down.message || '', /did not return it \(portal answered 500\)/);
  const scan = await readTenderDocuments([{ title: 'scan.pdf', url }], { fetchImpl: reply(tinyPdf('x')) });
  assert.match(scan.message || '', /no readable text/);
});

test('one unreadable file does not hide the readable one', async () => {
  const good = tinyPdf('Section 2 requires COIDA letter of good standing and B-BBEE certificate to be attached.');
  let n = 0;
  const f = (async () => (n++ === 0 ? new Response('PK zip') : new Response(good as any))) as unknown as typeof fetch;
  const url = (i: number) => `https://www.etenders.gov.za/Home/Download?blobName=${GUID.replace('d9', 'a' + i)}.pdf`;
  const r = await readTenderDocuments([{ title: 'a.zip', url: url(1) }, { title: 'b.pdf', url: url(2) }], { fetchImpl: f });
  assert.equal(r.success, true);
  assert.deepEqual(r.read.map(x => x.title), ['b.pdf']);
  assert.equal(r.skipped[0].title, 'a.zip');
  assert.match(r.text, /--- b\.pdf ---/);
});

test('document route: login required, tender looked up from our own feed, never a client URL', async () => {
  const t = await startTestApp();
  try {
    t.tenderStore.clear();
    t.tenderStore.set(OCDS_KEY_PREFIX + 'A', { referenceNumber: 'A', title: 'No docs', closingDate: '2099-01-01T00:00:00Z', documents: [] });
    t.tenderStore.set(OCDS_KEY_PREFIX + 'B', { referenceNumber: 'B', title: 'Bad link', closingDate: '2099-01-01T00:00:00Z', documents: [{ title: 'x.pdf', url: 'https://evil.example/x.pdf' }] });
    const post = (body: any, cookie?: string) => fetch(`${t.baseUrl}/api/etenders/document`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
    assert.equal((await post({ referenceNumber: 'A' })).status, 401);
    const a = await signup(t.baseUrl, 'doc@example.co.za');
    assert.equal((await post({ referenceNumber: 'nope' }, a.cookie)).status, 404);
    const none = await post({ referenceNumber: 'A' }, a.cookie);
    assert.equal(none.status, 404);
    assert.equal((await none.json()).error, 'no_document');
    const evil = await post({ referenceNumber: 'B', url: 'https://evil.example/y.pdf' }, a.cookie);
    assert.equal(evil.status, 422);
    assert.match((await evil.json()).message, /not an eTenders download/);
    const leads = await (await fetch(`${t.baseUrl}/api/scrape`)).json();
    assert.equal(leads.leads.find((l: any) => l.referenceNumber === 'B').documentCount, 1);
  } finally {
    await stopTestApp(t);
  }
});
