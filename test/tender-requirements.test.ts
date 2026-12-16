/**
 * Requirements read out of a tender document are kept for the account that read
 * them: that account's shortlist can then judge the tender, another account's
 * cannot, and an hourly sync does not erase the reading.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  requirementsFromRecord,
  recordTenderRequirements,
  tenderForTenant,
  requirementsForTenant,
  forgetTenantReadings,
  MAX_TENANT_READINGS,
} from '../src/lib/server/tenderRequirements';
import { createMemoryTenderArchive } from '../src/lib/server/tenderArchive';
import { refreshOcdsFeed, createFeedStatus, OCDS_KEY_PREFIX } from '../src/lib/server/ocdsSync';
import { buildMorningShortlist } from '../src/lib/server/morningShortlist';

const NOW = new Date('2026-12-05T10:00:00Z');
const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';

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

/** The tender as one account's shortlist would rank it. */
const rankedFor = (record: any, tenantId: string | undefined) =>
  buildMorningShortlist([tenderForTenant(record, tenantId)], PROFILE, NOW)[0];

test('only a reading that found something is worth storing', () => {
  assert.equal(requirementsFromRecord({ extractedComplianceChecklist: {} }, NOW), null, 'an empty checklist is not a reading');
  assert.equal(requirementsFromRecord({}, NOW), null);
  assert.equal(requirementsFromRecord({ extractedComplianceChecklist: { additionalDocuments: ['', '   '] } }, NOW), null);
  assert.equal(requirementsFromRecord({ cidbGradingRequired: ' 7CE ', extractedComplianceChecklist: {} }, NOW)?.cidbGradingRequired, '7CE');
  const kept = requirementsFromRecord(ANALYSED, NOW)!;
  assert.equal(kept.requirementsReadAt, NOW.toISOString());
  assert.equal(kept.extractedComplianceChecklist.csdRequired, true);
  assert.equal(kept.cidbGradingRequired, undefined);
});

test('a reading lands on the tender for the account that made it, and only that account', async () => {
  const store = new Map<string, any>();
  store.set(OCDS_KEY_PREFIX + 'FEED/1', feedTender());

  assert.equal(rankedFor(store.get(OCDS_KEY_PREFIX + 'FEED/1'), TENANT_A).verdict, 'unchecked');
  assert.equal(rankedFor(store.get(OCDS_KEY_PREFIX + 'FEED/1'), TENANT_B).verdict, 'unchecked');

  assert.equal(await recordTenderRequirements(store, undefined, 'FEED/1', TENANT_A, ANALYSED, NOW), true);
  const record = store.get(OCDS_KEY_PREFIX + 'FEED/1');

  // The account that ran the analysis gets a real verdict.
  assert.equal(rankedFor(record, TENANT_A).verdict, 'ready', 'with every requirement on file the tender is ready');
  assert.equal(rankedFor(record, TENANT_A).gapCount, 0);

  // Another account is untouched by it.
  assert.equal(rankedFor(record, TENANT_B).verdict, 'unchecked', "one account's analysis must not change another's verdict");
  assert.equal(requirementsForTenant(record, TENANT_B), null);

  // And nobody sees the reading through a record view that is not theirs.
  assert.equal(rankedFor(record, undefined).verdict, 'unchecked', 'an anonymous view knows nothing');
});

test('the shared record keeps readings keyed by account and never at the top level', async () => {
  const store = new Map<string, any>();
  store.set(OCDS_KEY_PREFIX + 'FEED/1', feedTender());
  await recordTenderRequirements(store, undefined, 'FEED/1', TENANT_A, ANALYSED, NOW);

  const record = store.get(OCDS_KEY_PREFIX + 'FEED/1');
  assert.equal(record.extractedComplianceChecklist, undefined, 'no shared checklist on the record');
  assert.equal(record.requirementsReadAt, undefined, 'no shared read time on the record');
  assert.equal(record.requirementsByTenant[TENANT_A].extractedComplianceChecklist.csdRequired, true);

  // The record a caller receives carries no other account's data and no map.
  const forB = tenderForTenant(record, TENANT_B);
  assert.equal(forB.requirementsByTenant, undefined, 'the readings map is never handed out');
  assert.equal(forB.extractedComplianceChecklist, undefined);
  assert.equal(JSON.stringify(forB).includes(TENANT_A), false, "another account's id never appears in the record");
});

test('a reading survives the next sync, still scoped to its account', async () => {
  const store = new Map<string, any>();
  store.set(OCDS_KEY_PREFIX + 'FEED/1', feedTender());
  await recordTenderRequirements(store, undefined, 'FEED/1', TENANT_A, ANALYSED, NOW);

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
  assert.equal(afterSync.requirementsByTenant[TENANT_A].extractedComplianceChecklist.csdRequired, true, 'the reading survived the sync');
  assert.equal(afterSync.extractedComplianceChecklist, undefined, 'the sync did not put a shared checklist back');
  assert.equal(rankedFor(afterSync, TENANT_A).verdict, 'ready');
  assert.equal(rankedFor(afterSync, TENANT_B).verdict, 'unchecked', 'the sync did not widen who sees it');
});

test('two accounts can each keep their own reading of the same tender', async () => {
  const store = new Map<string, any>();
  store.set(OCDS_KEY_PREFIX + 'FEED/1', feedTender());
  await recordTenderRequirements(store, undefined, 'FEED/1', TENANT_A, ANALYSED, NOW);
  await recordTenderRequirements(store, undefined, 'FEED/1', TENANT_B, {
    extractedComplianceChecklist: { csdRequired: true, additionalDocuments: [] },
  }, new Date(NOW.getTime() + 60_000));

  const record = store.get(OCDS_KEY_PREFIX + 'FEED/1');
  assert.equal(rankedFor(record, TENANT_A).verdict, 'ready', 'A needs CSD, SARS and B-BBEE, and has them');
  assert.equal(rankedFor(record, TENANT_B).verdict, 'ready', 'B needs only CSD, and has it');
  assert.notEqual(
    record.requirementsByTenant[TENANT_A].requirementsReadAt,
    record.requirementsByTenant[TENANT_B].requirementsReadAt,
  );
});

test('a leftover shared reading from the old version is ignored for everyone', async () => {
  const store = new Map<string, any>();
  store.set(OCDS_KEY_PREFIX + 'FEED/1', feedTender({
    extractedComplianceChecklist: ANALYSED.extractedComplianceChecklist,
    requirementsReadAt: NOW.toISOString(),
    requirementsKnown: true,
  }));

  const record = store.get(OCDS_KEY_PREFIX + 'FEED/1');
  assert.equal(rankedFor(record, TENANT_A).verdict, 'unchecked', 'an old shared reading does not judge anyone');
  assert.equal(rankedFor(record, TENANT_B).verdict, 'unchecked');
  const forA = tenderForTenant(record, TENANT_A);
  assert.equal(forA.extractedComplianceChecklist, undefined);
  assert.equal(forA.requirementsReadAt, undefined);
});

test('the readings one tender keeps are bounded', async () => {
  const store = new Map<string, any>();
  store.set(OCDS_KEY_PREFIX + 'FEED/1', feedTender());
  for (let i = 0; i < MAX_TENANT_READINGS + 5; i += 1) {
    await recordTenderRequirements(store, undefined, 'FEED/1', `tenant-${i}`, ANALYSED, new Date(NOW.getTime() + i * 1000));
  }
  const record = store.get(OCDS_KEY_PREFIX + 'FEED/1');
  assert.equal(Object.keys(record.requirementsByTenant).length, MAX_TENANT_READINGS);
  assert.ok(record.requirementsByTenant[`tenant-${MAX_TENANT_READINGS + 4}`], 'the newest reading is kept');
  assert.equal(record.requirementsByTenant['tenant-0'], undefined, 'the oldest is dropped');
});

test('an analysis with no account, or of something that is not a feed tender, changes nothing', async () => {
  const store = new Map<string, any>();
  assert.equal(await recordTenderRequirements(store, undefined, 'SOME/OTHER/REF', TENANT_A, ANALYSED, NOW), false);
  assert.equal(store.size, 0);
  assert.equal(await recordTenderRequirements(store, undefined, '', TENANT_A, ANALYSED, NOW), false);
  assert.equal(await recordTenderRequirements(store, undefined, undefined, TENANT_A, ANALYSED, NOW), false);

  store.set(OCDS_KEY_PREFIX + 'FEED/1', feedTender());
  assert.equal(await recordTenderRequirements(store, undefined, 'FEED/1', undefined, ANALYSED, NOW), false, 'no account, no write');
  assert.equal(await recordTenderRequirements(store, undefined, 'FEED/1', '', ANALYSED, NOW), false);
  assert.equal(store.get(OCDS_KEY_PREFIX + 'FEED/1').requirementsByTenant, undefined);
});

test('one account can never displace another account\'s saved reading', async () => {
  const store = new Map<string, any>();
  store.set(OCDS_KEY_PREFIX + 'FEED/1', feedTender());
  await recordTenderRequirements(store, undefined, 'FEED/1', TENANT_A, ANALYSED, NOW);

  // The same account analyses the same tender again and again.
  for (let i = 0; i < MAX_TENANT_READINGS * 2; i += 1) {
    await recordTenderRequirements(store, undefined, 'FEED/1', TENANT_B, ANALYSED, new Date(NOW.getTime() + i * 1000));
  }

  const record = store.get(OCDS_KEY_PREFIX + 'FEED/1');
  assert.deepEqual(Object.keys(record.requirementsByTenant).sort(), [TENANT_A, TENANT_B], 'each account holds one slot, however often it reads');
  assert.equal(record.requirementsByTenant[TENANT_A].requirementsReadAt, NOW.toISOString(), "A's reading is untouched");
  assert.equal(rankedFor(record, TENANT_A).verdict, 'ready');
});

test('erasing an account takes its reading with it, here and in the stored list', async () => {
  const store = new Map<string, any>();
  const archive = createMemoryTenderArchive();
  store.set(OCDS_KEY_PREFIX + 'FEED/1', feedTender());
  await recordTenderRequirements(store, archive, 'FEED/1', TENANT_A, ANALYSED, NOW);
  await recordTenderRequirements(store, archive, 'FEED/1', TENANT_B, ANALYSED, new Date(NOW.getTime() + 1000));

  const changed = await forgetTenantReadings(store, archive, TENANT_A);
  assert.ok(changed > 0);

  const record = store.get(OCDS_KEY_PREFIX + 'FEED/1');
  assert.equal(record.requirementsByTenant[TENANT_A], undefined, 'the erased account is gone from the live record');
  assert.ok(record.requirementsByTenant[TENANT_B], "another account's reading is left alone");
  assert.equal(JSON.stringify(record).includes(TENANT_A), false);

  const stored = (await archive.readAll()).find(r => r.referenceNumber === 'FEED/1')!;
  assert.equal(stored.requirementsByTenant?.[TENANT_A], undefined, 'the erased account is gone from the stored list too');
  assert.ok(stored.requirementsByTenant?.[TENANT_B]);

  // The last reading going leaves no empty map behind.
  await forgetTenantReadings(store, archive, TENANT_B);
  const cleared = store.get(OCDS_KEY_PREFIX + 'FEED/1');
  assert.equal(cleared.requirementsByTenant, undefined);
  assert.equal((await archive.readAll()).find(r => r.referenceNumber === 'FEED/1')!.requirementsByTenant, undefined);
});
