/**
 * Requirements read out of a tender document stay on the tender: the shortlist
 * can then judge it, and an hourly sync does not erase the reading.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requirementsFromRecord, recordTenderRequirements } from '../src/lib/server/tenderRequirements';
import { refreshOcdsFeed, createFeedStatus, OCDS_KEY_PREFIX } from '../src/lib/server/ocdsSync';
import { buildMorningShortlist } from '../src/lib/server/morningShortlist';

const NOW = new Date('2026-12-05T10:00:00Z');

function feedTender(overrides: Record<string, any> = {}): any {
  return {
    referenceNumber: 'FEED/1',
    title: 'Supply of laptops',
    closingDate: '2026-12-20T10:00:00Z',
    issuingDepartment: 'Dept',
    province: 'Western Cape',
    category: 'ICT & Technology',
    estimatedBudget: '',
    rawTextExcerpt: 'Supply of laptops',
    sourceUrl: 'https://www.etenders.gov.za/x',
    documents: [],
    requirementsKnown: false,
    ...overrides,
  };
}

const ANALYSED = {
  cidbGradingRequired: undefined,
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

test('only a reading that found something is worth storing', () => {
  assert.equal(requirementsFromRecord({ extractedComplianceChecklist: {} }, NOW), null, 'an empty checklist is not a reading');
  assert.equal(requirementsFromRecord({}, NOW), null);
  const kept = requirementsFromRecord(ANALYSED, NOW)!;
  assert.equal(kept.requirementsReadAt, NOW.toISOString());
  assert.equal(kept.extractedComplianceChecklist.csdRequired, true);
  assert.equal(kept.cidbGradingRequired, undefined);
});

test('a reading lands on the tender and the shortlist stops saying "not checked"', async () => {
  const store = new Map<string, any>();
  store.set(OCDS_KEY_PREFIX + 'FEED/1', feedTender());
  const before = buildMorningShortlist([store.get(OCDS_KEY_PREFIX + 'FEED/1')], PROFILE, NOW)[0];
  assert.equal(before.verdict, 'unchecked');

  assert.equal(await recordTenderRequirements(store, undefined, 'FEED/1', ANALYSED, NOW), true);
  const record = store.get(OCDS_KEY_PREFIX + 'FEED/1');
  assert.equal(record.requirementsKnown, true);
  assert.ok(record.requirementsReadAt);

  const after = buildMorningShortlist([record], PROFILE, NOW)[0];
  assert.equal(after.verdict, 'ready', 'with every requirement on file the tender is ready');
  assert.equal(after.gapCount, 0);
});

test('a reading is kept through the next sync instead of being wiped by it', async () => {
  const store = new Map<string, any>();
  store.set(OCDS_KEY_PREFIX + 'FEED/1', feedTender());
  await recordTenderRequirements(store, undefined, 'FEED/1', ANALYSED, NOW);

  const release = (id: string) => ({
    date: '2026-12-04T00:00:00Z',
    tender: {
      id,
      title: 'Supply of laptops',
      description: 'Supply of laptops',
      mainProcurementCategory: 'goods',
      value: { amount: 0, currency: 'ZAR' },
      tenderPeriod: { startDate: '2026-12-01T00:00:00Z', endDate: '2026-12-20T10:00:00Z' },
      procuringEntity: { name: 'Dept' },
      documents: [],
    },
  });
  const fakeFetch = (async () => ({ ok: true, status: 200, json: async () => ({ releases: [release('FEED/1')], links: {} }) })) as any;

  await refreshOcdsFeed(store, createFeedStatus(), { fetchImpl: fakeFetch, now: NOW, pageSize: 10, retryDelayMs: 0, source: 'ocds' });

  const afterSync = store.get(OCDS_KEY_PREFIX + 'FEED/1');
  assert.ok(afterSync, 'the tender is still in the list');
  assert.equal(afterSync.extractedComplianceChecklist?.csdRequired, true, 'the reading survived the sync');
  assert.equal(afterSync.requirementsKnown, true);
  assert.equal(buildMorningShortlist([afterSync], PROFILE, NOW)[0].verdict, 'ready');
});

test('an analysis of something that is not a feed tender creates nothing', async () => {
  const store = new Map<string, any>();
  assert.equal(await recordTenderRequirements(store, undefined, 'SOME/OTHER/REF', ANALYSED, NOW), false);
  assert.equal(store.size, 0);
  assert.equal(await recordTenderRequirements(store, undefined, '', ANALYSED, NOW), false);
});
