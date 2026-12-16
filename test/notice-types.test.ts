/**
 * A buyer's cancellation, regret letter, award notice or bidder list is not an
 * invitation to bid, however future its closing date looks.
 *
 * The case that started this: Eskom E0526BMSERIC, "Cancellation of Supply and
 * delivery of Capex Modular Building and facilities at various Power Stations",
 * whose addendum said the tender's validity had expired and it would be
 * re-advertised. It appeared as one of the eight open tenders in the 06:00
 * digest, marked "closes today".
 *
 * The rule has to be narrow as well as correct: an ordinary tender, a
 * re-advertised tender and an addendum that changes dates without cancelling
 * anything must all stay eligible, or the fix hides real work.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noticeTypeOf, mapPortalRow, mapOcdsRelease } from '../src/lib/server/ocdsSync';
import { buildMorningShortlist } from '../src/lib/server/morningShortlist';
import { buildDigestEmail } from '../src/lib/server/shortlistEmail';
import { startTestApp, stopTestApp, signup, type TestApp } from './helpers';

const NOW = new Date('2026-12-16T04:00:00Z'); // 06:00 SAST

const PROFILE = {
  csdNumber: 'MAAA0123456',
  taxComplianceStatusPin: '1234567890',
  bbbeeLevel: 2,
  coidaGoodStandingValid: true,
  province: 'Western Cape',
};

test('the exact Eskom cancellation is read as a cancellation, and ordinary tenders are not', () => {
  // Verbatim from the Treasury portal record the app ingested.
  assert.equal(
    noticeTypeOf('Cancellation of Supply and delivery of Capex Modular Building and facilities at various Power Stations'),
    'cancellation',
  );
  // Verbatim shapes the portal publishes.
  assert.equal(noticeTypeOf('CANCELLATION-Transformer Oil Inhibitor dosing for a period of 5 years.'), 'cancellation');
  assert.equal(noticeTypeOf('Regret Letter - Provision of Boiler and Turbine Auxiliary Valves Refurbishment'), 'regret');
  assert.equal(noticeTypeOf('LIST OF BIDDERS- TRANSFORMER SUBCONTRACTING FOR A PERIOD OF 6 MONTHS'), 'bidder_list');
  assert.equal(noticeTypeOf('PUBLICATION OF NAMES: PROVISION OF CAR WASH SERVICE FOR DUVHA POWER STATION'), 'bidder_list');
  assert.equal(noticeTypeOf('Award of contract: supply of PPE'), 'award');
  // A source that says it in the status instead of the words.
  assert.equal(noticeTypeOf('Supply of laptops', 'cancelled'), 'cancellation');

  // Everything below must stay eligible: these are real work.
  assert.equal(noticeTypeOf('Supply and Delivery of PPE.'), null);
  assert.equal(noticeTypeOf('Re-advert: Supply of laptops'), null, 'a re-advertised tender is a live opportunity');
  assert.equal(noticeTypeOf('ATNS/RFQ03/05/2026/27/BOARDROOM TABLES/Re-advert-2'), null);
  assert.equal(noticeTypeOf('Addendum 2: extension of closing date for Supply of laptops'), null, 'an addendum is not a cancellation');
  assert.equal(noticeTypeOf('Supply of cancellation forms and registers'), null, 'the word alone, mid-sentence, proves nothing');
  assert.equal(noticeTypeOf(''), null);
  assert.equal(noticeTypeOf(undefined), null);
});

test('the mapping carries the notice type from the source record, not from us', () => {
  const portal = mapPortalRow({
    id: 178267,
    closing_Date: '2026-12-16T08:00:00Z',
    description: 'Cancellation of Supply and delivery of Capex Modular Building and facilities at various Power Stations',
    tender_No: 'E0526BMSERIC',
    department: 'ESKOM',
    category: 'goods',
    province: 'National',
    supportDocument: [],
  }, NOW);
  assert.equal(portal?.noticeType, 'cancellation');
  assert.equal(portal?.referenceNumber, 'E0526BMSERIC');

  const ordinary = mapPortalRow({
    id: 2,
    closing_Date: '2026-12-20T08:00:00Z',
    description: 'Supply and Delivery of PPE.',
    tender_No: 'SCMNLM2027-062524',
    department: 'Naledi - NW Local Municipality',
    category: 'goods',
    province: 'North West',
    supportDocument: [],
  }, NOW);
  assert.equal(ordinary?.noticeType, null);

  const ocds = mapOcdsRelease({
    date: '2026-11-16T00:00:00Z',
    tender: {
      id: 178267,
      title: 'E0526BMSERIC',
      description: 'Cancellation of Supply and delivery of Capex Modular Building and facilities at various Power Stations',
      mainProcurementCategory: 'goods',
      value: { amount: 0, currency: 'ZAR' },
      tenderPeriod: { startDate: '2026-11-16T00:00:00Z', endDate: '2026-12-16T10:00:00Z' },
      procuringEntity: { name: 'ESKOM' },
      documents: [],
      status: '',
    },
  }, NOW);
  assert.equal(ocds?.noticeType, 'cancellation');
});

test('a cancellation notice is never shortlisted and never reaches the digest', () => {
  const cancellation = {
    referenceNumber: 'E0526BMSERIC',
    title: 'Cancellation of Supply and delivery of Capex Modular Building and facilities at various Power Stations',
    closingDate: '2026-12-16T08:00:00Z',
    issuingDepartment: 'ESKOM',
    province: 'National',
    category: 'goods',
    estimatedBudget: '',
    rawTextExcerpt: 'Cancellation of Supply and delivery of Capex Modular Building and facilities at various Power Stations',
    sourceUrl: 'https://www.etenders.gov.za/Home/opportunities?id=178267',
    documents: [],
    requirementsKnown: false,
    noticeType: 'cancellation' as const,
  };
  const genuine = {
    ...cancellation,
    referenceNumber: 'SCMNLM2027-062524',
    title: 'Supply and Delivery of PPE.',
    closingDate: '2026-12-17T10:00:00Z',
    issuingDepartment: 'Naledi - NW Local Municipality',
    noticeType: null,
  };

  const items = buildMorningShortlist([cancellation, genuine] as any, PROFILE as any, NOW);
  assert.deepEqual(items.map(i => i.referenceNumber), ['SCMNLM2027-062524'], 'only the genuine tender is shortlisted');

  const mail = buildDigestEmail({
    to: 'someone@example.co.za',
    items,
    feedUpdatedAt: NOW,
    unsubscribeUrl: 'https://app.test/api/unsubscribe?t=x',
    appUrl: 'https://app.test',
  })!;
  assert.equal(mail.text.includes('E0526BMSERIC'), false, 'the cancellation is not in the email');
  assert.match(mail.text, /Supply and Delivery of PPE/);
  assert.match(mail.text, /1 open tender matched/, 'the count is opportunities, not notices');
});

test('Discovery keeps the notice, marked, and does not count it as open', async () => {
  const t: TestApp = await startTestApp({ profileFieldKey: 'k'.repeat(64) } as any);
  try {
    t.tenderStore.clear();
    t.tenderStore.set('E0526BMSERIC', {
      referenceNumber: 'E0526BMSERIC',
      title: 'Cancellation of Supply and delivery of Capex Modular Building and facilities at various Power Stations',
      closingDate: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
      issuingDepartment: 'ESKOM',
      province: 'National',
      category: 'goods',
      estimatedBudget: '',
      rawTextExcerpt: 'Cancellation of Supply and delivery of Capex Modular Building and facilities at various Power Stations',
      sourceUrl: 'https://www.etenders.gov.za/Home/opportunities?id=178267',
      documents: [],
      requirementsKnown: false,
      noticeType: 'cancellation',
    });
    t.tenderStore.set('GENUINE/1', {
      referenceNumber: 'GENUINE/1',
      title: 'Supply and Delivery of PPE.',
      closingDate: new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString(),
      issuingDepartment: 'Naledi - NW Local Municipality',
      province: 'North West',
      category: 'goods',
      estimatedBudget: '',
      rawTextExcerpt: 'Supply and Delivery of PPE.',
      sourceUrl: 'https://www.etenders.gov.za/Home/opportunities?id=2',
      documents: [],
      requirementsKnown: false,
    });

    const body: any = await (await fetch(`${t.baseUrl}/api/scrape`)).json();
    const refs = body.leads.map((l: any) => l.referenceNumber);
    assert.ok(refs.includes('E0526BMSERIC'), 'the notice is still visible for reference');
    assert.ok(refs.includes('GENUINE/1'));
    const notice = body.leads.find((l: any) => l.referenceNumber === 'E0526BMSERIC');
    assert.equal(notice.opportunity, false);
    assert.equal(notice.noticeType, 'cancellation');
    assert.equal(body.openCount, 1, 'only the genuine tender is counted open');
    assert.equal(body.noticeCount, 1);
    assert.equal(body.leads[0].referenceNumber, 'GENUINE/1', 'opportunities are listed before notices');

    // The shortlist for a signed-in account agrees.
    const a = await signup(t.baseUrl, 'notice-check@test.example');
    const shortlist: any = await (await fetch(`${t.baseUrl}/api/shortlist`, { headers: { cookie: a.cookie } })).json();
    assert.deepEqual(shortlist.items.map((i: any) => i.referenceNumber), ['GENUINE/1']);
    assert.equal(shortlist.openCount, 1, 'the shortlist count excludes the notice');
  } finally {
    await stopTestApp(t);
  }
});
