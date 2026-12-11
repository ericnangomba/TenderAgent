/**
 * The last good tender feed. A Treasury outage or a redeploy must show the list
 * we already had, with the time of the sync that produced it, and must never
 * invent a record, a count or a time to fill the page. No network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb } from 'pg-mem';
import { createFeedStatus, refreshOcdsFeed, OCDS_KEY_PREFIX, type FeedStatus } from '../src/lib/server/ocdsSync';
import {
  createMemoryFeedSnapshotStore,
  createPostgresFeedSnapshotStore,
  parseFeedSnapshot,
  restoreFeedSnapshot,
  saveFeedSnapshot,
  snapshotJson,
  type FeedSnapshotStore,
} from '../src/lib/server/feedSnapshot';
import { startTestApp, stopTestApp } from './helpers';

const NOW = new Date('2026-12-11T10:00:00Z');

function release(id: string, end: string) {
  return {
    date: '2026-12-10T00:00:00Z',
    tender: {
      id,
      title: `Tender ${id}`,
      description: 'Supply of 6CE road works',
      tenderPeriod: { startDate: '2026-12-01T00:00:00Z', endDate: end },
      procuringEntity: { name: `Entity ${id}` },
      documents: [],
    },
  };
}

function fakeFetch(releases: any[]): typeof fetch {
  return (async () => ({ ok: true, status: 200, json: async () => ({ releases }) }) as any) as any;
}

function failingFetch(): typeof fetch {
  return (async () => ({ ok: false, status: 503, json: async () => ({}) }) as any) as any;
}

async function goodSync(store: Map<string, any>, status: FeedStatus, now = NOW) {
  await refreshOcdsFeed(store, status, {
    fetchImpl: fakeFetch([release('A', '2026-12-20T00:00:00Z'), release('B', '2026-12-21T00:00:00Z')]),
    now, source: 'ocds', retryDelayMs: 0,
  });
}

test('a list that a sync produced comes back after a restart, with its own time', async () => {
  const snapshotStore = createMemoryFeedSnapshotStore();
  const first = new Map<string, any>();
  const firstStatus = createFeedStatus();
  await goodSync(first, firstStatus);
  assert.equal(await saveFeedSnapshot(snapshotStore, firstStatus, first), true);

  // A new process: empty store, fresh status, nothing synced yet.
  const second = new Map<string, any>();
  const secondStatus = createFeedStatus();
  const restored = await restoreFeedSnapshot(snapshotStore, second, secondStatus);

  assert.equal(restored, true);
  assert.deepEqual([...second.keys()].sort(), [OCDS_KEY_PREFIX + 'A', OCDS_KEY_PREFIX + 'B']);
  assert.equal(secondStatus.lastSyncedAt, NOW.toISOString(), 'the time of the sync that produced the list');
  assert.equal(secondStatus.openCount, 2);
  assert.equal(secondStatus.lastError, null);
  assert.equal(secondStatus.lastAttemptAt, null, 'no attempt is in flight after a restart');
});

test('a failed pull never replaces the stored list', async () => {
  const snapshotStore = createMemoryFeedSnapshotStore();
  const store = new Map<string, any>();
  const status = createFeedStatus();
  await goodSync(store, status);
  await saveFeedSnapshot(snapshotStore, status, store);

  // The next pull fails: the live store keeps the records, and so must the copy.
  await refreshOcdsFeed(store, status, { fetchImpl: failingFetch(), now: new Date('2026-12-11T11:00:00Z'), source: 'ocds', retryDelayMs: 0 });
  assert.match(status.lastError || '', /503/);
  assert.equal(await saveFeedSnapshot(snapshotStore, status, store), false, 'a failed run writes nothing');

  const later = new Map<string, any>();
  const laterStatus = createFeedStatus();
  assert.equal(await restoreFeedSnapshot(snapshotStore, later, laterStatus), true);
  assert.equal(later.size, 2);
  assert.equal(laterStatus.lastSyncedAt, NOW.toISOString(), 'the stored time is still the last success');
  assert.equal(laterStatus.lastError, null);
});

test('a damaged stored copy is ignored, so the page behaves exactly as it does now', async () => {
  const bad = [
    null,
    '',
    'not json',
    '{}',
    '[]',
    JSON.stringify({ records: [] }),                                   // no status at all
    JSON.stringify({ status: {}, records: [] }),                       // no success time
    JSON.stringify({ status: { lastSyncedAt: 'not a date' }, records: [] }),
    JSON.stringify({ status: { lastSyncedAt: NOW.toISOString() }, records: 'nope' }),
    JSON.stringify({ status: { lastSyncedAt: NOW.toISOString() }, records: [{ title: 'no reference' }] }),
    JSON.stringify({ status: { lastSyncedAt: NOW.toISOString() }, records: [{ referenceNumber: 'A', closingDate: 'whenever' }] }),
  ];
  for (const raw of bad) assert.equal(parseFeedSnapshot(raw), null, `rejected: ${String(raw).slice(0, 40)}`);

  for (const raw of bad) {
    const store = new Map<string, any>();
    const status = createFeedStatus();
    const snapshotStore: FeedSnapshotStore = { async read() { return raw; }, async write() {} };
    assert.equal(await restoreFeedSnapshot(snapshotStore, store, status), false);
    assert.equal(store.size, 0);
    assert.equal(status.lastSyncedAt, null, 'no success time is invented');
    assert.equal(status.openCount, 0);
  }
});

test('a store that cannot be read or written is a logged miss, never a failure', async () => {
  const store = new Map<string, any>();
  const status = createFeedStatus();
  await goodSync(store, status);

  const broken: FeedSnapshotStore = {
    async read() { throw new Error('connection refused'); },
    async write() { throw new Error('connection refused'); },
  };
  const fresh = new Map<string, any>();
  const freshStatus = createFeedStatus();
  assert.equal(await restoreFeedSnapshot(broken, fresh, freshStatus), false);
  assert.equal(fresh.size, 0);
  assert.equal(freshStatus.lastSyncedAt, null);
  assert.equal(await saveFeedSnapshot(broken, status, store), false, 'the sync that succeeded still stands');

  // No store at all (a driver that cannot keep one) is the same as no snapshot.
  assert.equal(await restoreFeedSnapshot(undefined, fresh, freshStatus), false);
  assert.equal(await saveFeedSnapshot(undefined, status, store), false);
});

test('an empty successful pull does not erase the list we already have', async () => {
  const store = new Map<string, any>();
  const status = createFeedStatus();
  status.lastSyncedAt = NOW.toISOString();
  status.lastError = null;
  assert.equal(snapshotJson(status, store), null);
});

test('restoring keeps unrelated records and replaces only the feed', async () => {
  const snapshotStore = createMemoryFeedSnapshotStore();
  const first = new Map<string, any>();
  const firstStatus = createFeedStatus();
  await goodSync(first, firstStatus);
  await saveFeedSnapshot(snapshotStore, firstStatus, first);

  const target = new Map<string, any>();
  target.set(OCDS_KEY_PREFIX + 'OLD', { referenceNumber: 'OLD' });
  target.set('tenant-record', { tenantId: 't1', referenceNumber: 'X' });
  const status = createFeedStatus();
  assert.equal(await restoreFeedSnapshot(snapshotStore, target, status), true);
  assert.equal(target.has(OCDS_KEY_PREFIX + 'OLD'), false, 'stale feed records are replaced, not merged');
  assert.equal(target.has('tenant-record'), true, 'tenant records are never touched');
});

test('Postgres keeps one row that survives a new process', async () => {
  const db = newDb();
  const pool = new (db.adapters.createPg().Pool)();
  const snapshotStore = createPostgresFeedSnapshotStore(pool);

  // Nothing stored yet, and the table does not exist: a miss, not an error.
  assert.equal(await snapshotStore.read(), null);

  const store = new Map<string, any>();
  const status = createFeedStatus();
  await goodSync(store, status);
  assert.equal(await saveFeedSnapshot(snapshotStore, status, store), true);

  // A second process on the same database.
  const otherPool = new (db.adapters.createPg().Pool)();
  const otherStore = createPostgresFeedSnapshotStore(otherPool);
  const restored = new Map<string, any>();
  const restoredStatus = createFeedStatus();
  assert.equal(await restoreFeedSnapshot(otherStore, restored, restoredStatus), true);
  assert.deepEqual([...restored.keys()].sort(), [OCDS_KEY_PREFIX + 'A', OCDS_KEY_PREFIX + 'B']);
  assert.equal(restoredStatus.lastSyncedAt, NOW.toISOString());

  // Saving again replaces the row rather than adding one.
  await goodSync(restored, restoredStatus, new Date('2026-12-11T12:00:00Z'));
  assert.equal(await saveFeedSnapshot(otherStore, restoredStatus, restored), true);
  const { rows } = await otherPool.query('SELECT count(*)::int AS n FROM foundation_feed_snapshot');
  assert.equal(Number(rows[0].n), 1);
  const again = new Map<string, any>();
  const againStatus = createFeedStatus();
  assert.equal(await restoreFeedSnapshot(snapshotStore, again, againStatus), true);
  assert.equal(againStatus.lastSyncedAt, '2026-12-11T12:00:00.000Z', 'the newest good sync wins');
});

test('the restored list is what the discovery page serves', async () => {
  const t = await startTestApp();
  try {
    const snapshotStore = createMemoryFeedSnapshotStore();
    const first = new Map<string, any>();
    const firstStatus = createFeedStatus();
    await goodSync(first, firstStatus);
    await saveFeedSnapshot(snapshotStore, firstStatus, first);

    // A restart with Treasury unreachable: the process starts with an empty feed.
    t.tenderStore.clear();
    const status = createFeedStatus();
    assert.equal(await restoreFeedSnapshot(snapshotStore, t.tenderStore, status), true);

    const body = await (await fetch(`${t.baseUrl}/api/scrape`)).json();
    assert.equal(body.count, 2, 'the last known tenders are served, not an empty page');
    assert.deepEqual(body.leads.map((l: any) => l.referenceNumber).sort(), ['A', 'B']);
    assert.ok(body.leads.every((l: any) => l.title && l.closingDate && l.link), 'each lead keeps the fields the page renders');
  } finally {
    await stopTestApp(t);
  }
});
