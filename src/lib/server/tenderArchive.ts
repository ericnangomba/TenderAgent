/**
 * The tenders the feed has already seen, kept in the database rather than only
 * in this process's memory.
 *
 * The live Treasury sync is still the only place a tender comes from: nothing
 * here fetches, maps or invents a record, it only remembers what a sync that
 * already succeeded produced. That is what stops a portal outage, a restart or
 * a redeploy from showing a new person an empty product - the list we had is
 * still there, with the date it is from.
 *
 * Rules kept here:
 * - A row is written only for a record a real sync produced.
 * - Nothing is deleted because a pull failed; rows are only aged out once they
 *   closed long ago, so the list keeps a useful history without growing forever.
 * - A row that cannot be read back as a tender is ignored rather than guessed at.
 */
import type { PoolLike } from './repos/postgres';

export interface ArchivedTender {
  referenceNumber: string;
  closingDate: string;
  [key: string]: any;
}

export interface TenderArchiveStore {
  /** Every stored tender, most recently closed first. */
  readAll(): Promise<ArchivedTender[]>;
  /** Insert or refresh these tenders. Returns how many were written. */
  upsert(records: any[]): Promise<number>;
  /** When the newest stored tender was last seen in a successful sync, or null. */
  lastStoredAt(): Promise<string | null>;
  /**
   * Drop one account's stored requirement readings from every tender it read.
   * Called only after an account is erased: the reading is derived from a public
   * document, but it is kept under the account's own id, so it goes with them.
   * Returns how many tender records changed.
   */
  removeTenantReadings(tenantId: string): Promise<number>;
}

/** Keep a tender this long after it closes, so the list still carries history. */
export const ARCHIVE_RETENTION_DAYS = 90;

const CHUNK = 100;
const MAX_ROWS = 5000;

/** A record we can store and later show: an id and a real closing date. */
export function usableArchivedTender(record: any): record is ArchivedTender {
  return Boolean(record) && typeof record === 'object' && !Array.isArray(record)
    && typeof record.referenceNumber === 'string' && record.referenceNumber.trim().length > 0
    && typeof record.closingDate === 'string' && !Number.isNaN(Date.parse(record.closingDate));
}

export function createMemoryTenderArchive(): TenderArchiveStore {
  const rows = new Map<string, ArchivedTender>();
  let storedAt: string | null = null;
  return {
    async readAll() { return Array.from(rows.values()); },
    async upsert(records) {
      let written = 0;
      for (const record of records) {
        if (!usableArchivedTender(record)) continue;
        rows.set(record.referenceNumber, record);
        written += 1;
      }
      if (written) storedAt = new Date().toISOString();
      return written;
    },
    async lastStoredAt() { return storedAt; },
    async removeTenantReadings(tenantId) {
      let changed = 0;
      for (const [ref, row] of rows) {
        const readings = row?.requirementsByTenant;
        if (!readings || typeof readings !== 'object' || !(tenantId in readings)) continue;
        const next = { ...readings };
        delete next[tenantId];
        const updated: any = { ...row };
        if (Object.keys(next).length) updated.requirementsByTenant = next;
        else delete updated.requirementsByTenant;
        rows.set(ref, updated);
        changed += 1;
      }
      return changed;
    },
  };
}

/**
 * One row per tender, keyed by reference. The table is created on first use
 * rather than in the boot schema, so a database that has never stored a tender
 * is untouched until a sync actually succeeds.
 */
export function createPostgresTenderArchive(pool: PoolLike): TenderArchiveStore {
  let tableReady: Promise<void> | null = null;
  const ensureTable = (): Promise<void> => {
    if (!tableReady) {
      tableReady = pool.query(`CREATE TABLE IF NOT EXISTS foundation_tenders (
  reference_number text PRIMARY KEY,
  closing_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  payload jsonb NOT NULL
)`).then(() => undefined).catch(() => undefined);
    }
    return tableReady;
  };
  return {
    async readAll() {
      await ensureTable();
      const { rows } = await pool.query(
        'SELECT payload FROM foundation_tenders ORDER BY closing_at DESC LIMIT $1',
        [MAX_ROWS],
      );
      return rows
        .map((row: any) => (typeof row.payload === 'string' ? safeParse(row.payload) : row.payload))
        .filter(usableArchivedTender);
    },
    async upsert(records) {
      await ensureTable();
      const list = records.filter(usableArchivedTender);
      let written = 0;
      for (let i = 0; i < list.length; i += CHUNK) {
        const chunk = list.slice(i, i + CHUNK);
        const values: any[] = [];
        const tuples: string[] = [];
        chunk.forEach((record, n) => {
          const base = n * 3;
          tuples.push(`($${base + 1}, $${base + 2}, now(), $${base + 3}::jsonb)`);
          values.push(record.referenceNumber, record.closingDate, JSON.stringify(record));
        });
        await pool.query(
          `INSERT INTO foundation_tenders (reference_number, closing_at, last_seen_at, payload)
           VALUES ${tuples.join(', ')}
           ON CONFLICT (reference_number) DO UPDATE
             SET closing_at = EXCLUDED.closing_at, last_seen_at = now(), payload = EXCLUDED.payload`,
          values,
        );
        written += chunk.length;
      }
      // Age out long-closed rows so the table stays bounded. The cutoff is
      // computed here, not in SQL, so it is a plain timestamp parameter.
      const cutoff = new Date(Date.now() - ARCHIVE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
      await pool.query('DELETE FROM foundation_tenders WHERE closing_at < $1', [cutoff]);
      return written;
    },
    async removeTenantReadings(tenantId) {
      await ensureTable();
      const { rows } = await pool.query('SELECT reference_number, payload FROM foundation_tenders', []);
      let changed = 0;
      for (const row of rows) {
        const payload = typeof row.payload === 'string' ? safeParse(row.payload) : row.payload;
        const readings = payload?.requirementsByTenant;
        if (!readings || typeof readings !== 'object' || !(tenantId in readings)) continue;
        const next = { ...readings };
        delete next[tenantId];
        const updated: any = { ...payload };
        if (Object.keys(next).length) updated.requirementsByTenant = next;
        else delete updated.requirementsByTenant;
        await pool.query('UPDATE foundation_tenders SET payload = $2::jsonb WHERE reference_number = $1', [row.reference_number, JSON.stringify(updated)]);
        changed += 1;
      }
      return changed;
    },
    async lastStoredAt() {
      await ensureTable();
      const { rows } = await pool.query('SELECT max(last_seen_at) AS seen FROM foundation_tenders');
      const seen = rows[0]?.seen;
      if (!seen) return null;
      const at = seen instanceof Date ? seen : new Date(seen);
      return Number.isNaN(at.getTime()) ? null : at.toISOString();
    },
  };
}

function safeParse(json: string): any {
  try { return JSON.parse(json); } catch { return null; }
}

/**
 * Keep this run's tenders in the database. Best effort: a store that is down
 * must never fail a sync that already succeeded, so the error is logged and 0
 * is returned.
 */
export async function archiveTenders(
  store: TenderArchiveStore | undefined,
  records: any[],
): Promise<number> {
  if (!store || !records.length) return 0;
  try {
    return await store.upsert(records);
  } catch (err: any) {
    console.error(`[tender-feed] could not keep the tender list in the database: ${String(err?.message || err)}`);
    return 0;
  }
}
