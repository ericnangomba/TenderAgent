/**
 * The last good tender feed, kept in the store so a Treasury outage or a
 * redeploy shows the list we already had instead of an empty page.
 *
 * Rules this file keeps:
 * - The live Treasury sync is still the only place tenders come from. Nothing
 *   here fetches, maps or invents a record; it only remembers what a sync that
 *   already succeeded produced.
 * - A snapshot is written only after a sync that succeeded. A failed pull
 *   leaves the stored copy exactly as it was.
 * - A stored copy that cannot be read, parsed or understood is ignored, and the
 *   page then behaves exactly as it does without this file. No time, count or
 *   record is ever invented to fill a gap.
 */
import { OCDS_KEY_PREFIX, OCDS_SOURCE_LABEL, type FeedStatus, type OcdsTenderRecord } from './ocdsSync';
import type { PoolLike } from './repos/postgres';

export interface FeedSnapshot {
  /** When the sync that produced this list succeeded (ISO 8601). */
  savedAt: string;
  status: FeedStatus;
  records: OcdsTenderRecord[];
}

/**
 * Where the snapshot lives. Both drivers keep the JSON text rather than an
 * object so a damaged row is a parse failure here, not a surprise further in.
 */
export interface FeedSnapshotStore {
  read(): Promise<string | null>;
  write(json: string): Promise<void>;
}

const SNAPSHOT_ID = 'current';

/** A feed this size is not a Treasury pull; treat it as a damaged copy. */
const MAX_RECORDS = 5000;

export function createMemoryFeedSnapshotStore(): FeedSnapshotStore {
  let stored: string | null = null;
  return {
    async read() { return stored; },
    async write(json) { stored = json; },
  };
}

/**
 * One row, replaced on every successful sync. The table is created on first use
 * rather than in the boot schema, so an older database that has never stored a
 * snapshot is untouched until a sync actually succeeds.
 */
export function createPostgresFeedSnapshotStore(pool: PoolLike): FeedSnapshotStore {
  let tableReady: Promise<void> | null = null;
  const ensureTable = (): Promise<void> => {
    if (!tableReady) {
      // Idempotent and best effort. A database that already has the table is
      // unaffected, and a failure here is not hidden: the query that follows
      // fails too, and the caller logs that it could not keep the list.
      tableReady = pool.query(`CREATE TABLE IF NOT EXISTS foundation_feed_snapshot (
  id text PRIMARY KEY,
  saved_at timestamptz NOT NULL,
  payload jsonb NOT NULL
)`).then(() => undefined).catch(() => undefined);
    }
    return tableReady;
  };
  return {
    async read() {
      await ensureTable();
      const { rows } = await pool.query('SELECT payload FROM foundation_feed_snapshot WHERE id = $1', [SNAPSHOT_ID]);
      const payload = rows[0]?.payload;
      if (payload == null) return null;
      return typeof payload === 'string' ? payload : JSON.stringify(payload);
    },
    async write(json) {
      await ensureTable();
      await pool.query(
        `INSERT INTO foundation_feed_snapshot (id, saved_at, payload) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET saved_at = EXCLUDED.saved_at, payload = EXCLUDED.payload`,
        [SNAPSHOT_ID, new Date(), json],
      );
    },
  };
}

/**
 * Accept only a copy complete enough to show. Anything else is treated as no
 * snapshot at all: a record without a reference or a closing date could not be
 * opened or ranked, and a snapshot without a real success time could only be
 * displayed with an invented one.
 */
export function parseFeedSnapshot(raw: string | null): FeedSnapshot | null {
  if (!raw) return null;
  let value: any;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const status = value.status;
  const records = value.records;
  if (!status || typeof status !== 'object' || !Array.isArray(records)) return null;
  if (records.length > MAX_RECORDS) return null;
  const syncedAt = typeof status.lastSyncedAt === 'string' && !Number.isNaN(Date.parse(status.lastSyncedAt))
    ? status.lastSyncedAt
    : null;
  if (!syncedAt) return null;
  const kept = records.filter((r: any) => (
    r && typeof r === 'object' && !Array.isArray(r)
    && typeof r.referenceNumber === 'string' && r.referenceNumber.trim().length > 0
    && typeof r.closingDate === 'string' && !Number.isNaN(Date.parse(r.closingDate))
  )) as OcdsTenderRecord[];
  if (records.length > 0 && kept.length === 0) return null;
  return {
    savedAt: syncedAt,
    status: {
      source: typeof status.source === 'string' && status.source ? status.source : OCDS_SOURCE_LABEL,
      // The sync that produced this list is over: there is no attempt in flight
      // and no error to report, so neither is carried across a restart.
      lastAttemptAt: null,
      lastSyncedAt: syncedAt,
      lastError: null,
      warning: typeof status.warning === 'string' ? status.warning : null,
      openCount: kept.length,
    },
    records: kept,
  };
}

/** The JSON to store, or null when this run has nothing worth keeping. */
export function snapshotJson(status: FeedStatus, tenderStore: Map<string, any>): string | null {
  if (!status.lastSyncedAt || status.lastError) return null;
  const records = [...tenderStore.entries()]
    .filter(([key]) => key.startsWith(OCDS_KEY_PREFIX))
    .map(([, record]) => record);
  // An empty successful pull does not erase the list we have: the older list is
  // still the last known tenders, and its own time is shown with it.
  if (!records.length) return null;
  return JSON.stringify({ savedAt: status.lastSyncedAt, status, records } satisfies FeedSnapshot);
}

/**
 * Keep this run's list. Best effort: a store that is down must never fail the
 * sync that already succeeded, so the error is logged and reported as false.
 */
export async function saveFeedSnapshot(
  store: FeedSnapshotStore | undefined,
  status: FeedStatus,
  tenderStore: Map<string, any>,
): Promise<boolean> {
  if (!store) return false;
  const json = snapshotJson(status, tenderStore);
  if (!json) return false;
  try {
    await store.write(json);
    return true;
  } catch (err: any) {
    console.error(`[tender-feed] could not keep the last good list: ${String(err?.message || err)}`);
    return false;
  }
}

/**
 * Put the last good list back before the first sync of a new process. Returns
 * false, changing nothing, when there is no usable snapshot.
 */
export async function restoreFeedSnapshot(
  store: FeedSnapshotStore | undefined,
  tenderStore: Map<string, any>,
  status: FeedStatus,
): Promise<boolean> {
  if (!store) return false;
  let raw: string | null = null;
  try {
    raw = await store.read();
  } catch (err: any) {
    console.error(`[tender-feed] could not read the last good list: ${String(err?.message || err)}`);
    return false;
  }
  const snapshot = parseFeedSnapshot(raw);
  if (!snapshot) return false;
  for (const key of Array.from(tenderStore.keys())) if (key.startsWith(OCDS_KEY_PREFIX)) tenderStore.delete(key);
  for (const record of snapshot.records) tenderStore.set(OCDS_KEY_PREFIX + record.referenceNumber, record);
  status.source = snapshot.status.source;
  status.lastAttemptAt = null;
  status.lastSyncedAt = snapshot.status.lastSyncedAt;
  status.lastError = null;
  status.warning = snapshot.status.warning;
  status.openCount = snapshot.records.length;
  return true;
}
