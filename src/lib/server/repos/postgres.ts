/**
 * PostgreSQL repositories (Neon-compatible). Selected with STORE=postgres +
 * DATABASE_URL. connectPostgres() applies the idempotent schema before the
 * repos are used; the pool is injectable so tests can substitute an in-memory
 * Postgres (pg-mem) without network access.
 *
 * Concurrency: tryConsume is a single conditional UPDATE that takes the row
 * lock, so exactly one concurrent caller wins the last unit of an allowance -
 * the same guarantee the memory driver gets from the single-threaded loop.
 */
import { Pool } from 'pg';
import { createPostgresPilot } from './postgresPilot';
import { AccountDeletionError } from '../accountLifecycle';
import type {
  FoundationRepos, Tenant, User, Session, Entitlement, BillingEventRecord, UsageCounter, TenantProfile, DeletionLedgerEntry, MfaRecord, MfaEmailCode } from './types';
import type { BidApplication } from '../readiness';
import { createPostgresFeedSnapshotStore } from '../feedSnapshot';
import { createPostgresTenderArchive } from '../tenderArchive';

/** Minimal pool surface so pg-mem adapters work in tests. */
export interface PoolLike {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
}

export const POSTGRES_SCHEMA = `
CREATE TABLE IF NOT EXISTS foundation_beta_changes (
  id text PRIMARY KEY, action text NOT NULL, actor_id text NOT NULL, user_id text, at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_beta_campaign (
  singleton integer PRIMARY KEY CHECK (singleton = 1),
  id text UNIQUE NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  created_by text NOT NULL, CHECK (ends_at = starts_at + interval '7 days')
);
CREATE TABLE IF NOT EXISTS foundation_beta_invites (
  user_id text PRIMARY KEY, tenant_id text NOT NULL, campaign_id text NOT NULL,
  code_hash text UNIQUE NOT NULL, issued_by text NOT NULL, issued_at timestamptz NOT NULL,
  redeemed_at timestamptz
);
CREATE TABLE IF NOT EXISTS foundation_tenants (
  id text PRIMARY KEY,
  company_name text NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_users (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  tenant_id text NOT NULL,
  token_hash text UNIQUE NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_entitlements (
  tenant_id text PRIMARY KEY,
  plan_id text,
  status text,
  current_period_end timestamptz,
  cancel_at_period_end boolean,
  provider_name text,
  provider_subscription_ref text,
  refunded_at timestamptz,
  last_event_at timestamptz,
  last_event_id text,
  updated_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_billing_events (
  event_id text PRIMARY KEY,
  provider text NOT NULL,
  type text NOT NULL,
  tenant_id text NOT NULL,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_usage_counters (
  tenant_id text NOT NULL,
  period_key text NOT NULL,
  analyses integer NOT NULL DEFAULT 0,
  serpapi_lookups integer NOT NULL DEFAULT 0,
  bonus_analyses integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, period_key)
);
-- Additive: operator analysis grants. Consumed counts are never rewritten, so
-- an existing database keeps its history and only gains the new column.
ALTER TABLE foundation_usage_counters ADD COLUMN IF NOT EXISTS bonus_analyses integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS foundation_profiles (
  tenant_id text PRIMARY KEY,
  profile jsonb NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_applications (
  id text NOT NULL,
  tenant_id text NOT NULL,
  tender_ref text NOT NULL,
  title text NOT NULL,
  state text NOT NULL,
  requirements jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS foundation_mfa (
  user_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  secret_enc text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  recovery_hashes jsonb NOT NULL DEFAULT '[]',
  last_totp_counter bigint NOT NULL DEFAULT -1,
  enrolled_at timestamptz,
  updated_at timestamptz NOT NULL
);
`;

export async function ensurePostgresSchema(pool: PoolLike): Promise<void> {
  await pool.query(POSTGRES_SCHEMA);
  // Column-level upgrades for databases created before MFA: CREATE TABLE IF
  // NOT EXISTS never alters an existing table, so add the MFA flags here.
  await pool.query(`ALTER TABLE foundation_sessions ADD COLUMN IF NOT EXISTS mfa_verified boolean NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE foundation_sessions ADD COLUMN IF NOT EXISTS pending_mfa boolean NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE foundation_mfa ADD COLUMN IF NOT EXISTS last_totp_counter bigint NOT NULL DEFAULT -1`);
  // Emailed second-factor codes: one row per user, digest only. Issuing a new
  // code replaces the row, so an older code stops working immediately.
  await pool.query(`CREATE TABLE IF NOT EXISTS foundation_mfa_email_codes (
  user_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  email text NOT NULL,
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
)`);
  // Enquiry reference captured at sign-up from a tracked link. Reporting only:
  // nothing reads it for entitlement or usage.
  await pool.query(`ALTER TABLE foundation_users ADD COLUMN IF NOT EXISTS signup_ref text`);
  // Operator removal record. No foreign key to the account on purpose: the row
  // has to outlive the account it names, so the history still says who was
  // removed after their rows are gone.
  await pool.query(`CREATE TABLE IF NOT EXISTS foundation_account_removals (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  tenant_id text NOT NULL,
  email text NOT NULL,
  company_name text NOT NULL DEFAULT '',
  removed_at timestamptz NOT NULL,
  removed_by_user_id text NOT NULL,
  removed_by_email text NOT NULL
)`);
}

/** Connect a real Postgres and apply the schema before serving.
 *
 *  TLS: sslmode=require encrypts but does NOT verify the server certificate,
 *  which leaves the connection open to MITM on hostile networks. This driver
 *  verifies certificates (verify-full semantics) by default - Neon serves
 *  publicly trusted certs, so the system CA store is enough. PGSSL=disable is
 *  the explicit escape hatch for a local dev database without TLS; never set
 *  it for a networked database. */
export async function connectPostgres(uri: string, enableDeletionConstraints = false): Promise<Pool> {
  // Verified live against Neon (pg 8.23.1, PostgreSQL 18.6): the console
  // connection string (sslmode=require&channel_binding=require) connects as-is
  // - pg ignores channel_binding rather than failing. The explicit ssl option
  // still matters: pg 8 treats sslmode=require as verify-full, but pg 9 will
  // adopt weaker libpq semantics, so certificate verification is pinned here
  // instead of inherited from the string. PGSSL=disable is the explicit
  // escape hatch for a local dev database without TLS; never set it for a
  // networked database.
  const ssl = process.env.PGSSL === 'disable' ? false : { rejectUnauthorized: true };
  const pool = new Pool({ connectionString: uri, max: 5, ssl, connectionTimeoutMillis: 15000 });
  try {
    await ensurePostgresSchema(pool);
    if (enableDeletionConstraints) {
      await ensureTenantForeignKeys(pool);
      await ensureDeletionLedgerTable(pool);
    }
    return pool;
  } catch {
    try { await pool.end(); } catch { /* preserve the sanitized error */ }
    throw new Error('Postgres initialization failed. Check database connectivity and schema permissions privately.');
  }
}

/** Existing orphan rows cause startup to fail closed, never automatic deletion.
 * Foreign-key row locks serialize every insert/update with tenant erasure,
 * including late webhook/usage writes, across processes. */
export async function ensureTenantForeignKeys(pool: PoolLike): Promise<void> {
  for (const table of ['users','sessions','entitlements','billing_events','usage_counters','profiles','applications','mfa','mfa_email_codes']) {
    const name = `foundation_${table}_tenant_live`;
    await pool.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '${name}' AND conrelid = 'foundation_${table}'::regclass) THEN
        ALTER TABLE foundation_${table} ADD CONSTRAINT ${name}
        FOREIGN KEY (tenant_id) REFERENCES foundation_tenants(id) ON DELETE CASCADE;
      END IF;
    END $$`);
  }
}

/** In-database record of completed erasures: tenant ID and time only, never
 *  customer content. Created only in deletion-enabled startup so the default
 *  production schema is unchanged. A restore to a pre-deletion point loses
 *  these rows together with the deletions themselves, which is why the
 *  operator also keeps an external copy for reconciliation. */
export async function ensureDeletionLedgerTable(pool: PoolLike): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS foundation_deletion_ledger (
  tenant_id text PRIMARY KEY,
  erased_at timestamptz NOT NULL
)`);
}

interface DeletionClient extends PoolLike { release(error?: boolean): void; }
interface DeletionPool extends PoolLike { connect(): Promise<DeletionClient>; }

export async function erasePostgresTenant(pool: DeletionPool, tenantId: string): Promise<void> {
  const client = await pool.connect();
  let committing = false;
  let discard = false;
  let released = false;
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '10s'");
    await client.query("SET LOCAL statement_timeout = '30s'");
    const tenant = await client.query('SELECT id FROM foundation_tenants WHERE id=$1 FOR UPDATE', [tenantId]);
    if (!tenant.rows.length) { await client.query('ROLLBACK'); return; }
    await client.query('SELECT tenant_id FROM foundation_entitlements WHERE tenant_id=$1 FOR UPDATE', [tenantId]);
    const external = await client.query(`SELECT 1 FROM foundation_entitlements WHERE tenant_id=$1
      AND ((provider_name IS NOT NULL AND provider_name NOT IN ('mock','operator_comp')) OR (provider_name IS NULL AND provider_subscription_ref IS NOT NULL))
      UNION ALL SELECT 1 FROM foundation_billing_events WHERE tenant_id=$1 AND provider NOT IN ('mock','operator_comp')`, [tenantId]);
    if (external.rows.length) throw new AccountDeletionError('billing_resolution_required');
    // Record the completed erasure in the same transaction, then delete.
    // FK ON DELETE CASCADE covers every foundation table and prevents resurrection.
    await client.query('INSERT INTO foundation_deletion_ledger (tenant_id, erased_at) VALUES ($1, now()) ON CONFLICT (tenant_id) DO NOTHING', [tenantId]);
    await client.query('DELETE FROM foundation_tenants WHERE id=$1', [tenantId]);
    committing = true;
    await client.query('COMMIT');
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { discard = true; }
    if (committing) {
      discard = true;
      // Discard before acquiring a separate connection, including on max=1 pools.
      client.release(true); released = true;
      // Verify with a separate connection. If gone, the transaction committed.
      try {
        const check = await pool.query('SELECT id FROM foundation_tenants WHERE id=$1', [tenantId]);
        if (!check.rows.length) return;
      } catch { /* unconfirmed, do not claim success or silently retry */ }
      throw new AccountDeletionError('deletion_outcome_unconfirmed', 503);
    }
    if (e instanceof AccountDeletionError) throw e;
    throw new AccountDeletionError('account_deletion_failed', 503);
  } finally { if (!released) client.release(discard); }
}

const USAGE_COLUMN: Record<'analyses' | 'serpapiLookups', string> = {
  analyses: 'analyses',
  serpapiLookups: 'serpapi_lookups',
};

const asDate = (v: any): Date => (v instanceof Date ? v : new Date(v));
const asDateOrNull = (v: any): Date | null => (v == null ? null : asDate(v));

function toUsage(row: any): UsageCounter {
  return {
    tenantId: row.tenant_id,
    periodKey: row.period_key,
    analyses: Number(row.analyses),
    serpapiLookups: Number(row.serpapi_lookups),
    bonusAnalyses: Number(row.bonus_analyses || 0),
  };
}

function toApplication(row: any): BidApplication {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    tenderRef: row.tender_ref,
    title: row.title,
    state: row.state,
    requirements: typeof row.requirements === 'string' ? JSON.parse(row.requirements) : row.requirements,
    createdAt: asDate(row.created_at),
    updatedAt: asDate(row.updated_at),
  };
}

export function createPostgresRepos(pool: PoolLike, tenantConstraintsReady = false): FoundationRepos {
  return {
    pilot: typeof (pool as any).connect === 'function' ? createPostgresPilot(pool as any) : undefined,
    feedSnapshot: createPostgresFeedSnapshotStore(pool),
    tenderArchive: createPostgresTenderArchive(pool),
    accountDeletion: tenantConstraintsReady && typeof (pool as any).connect === 'function' ? {
      erase: (tenantId: string) => erasePostgresTenant(pool as DeletionPool, tenantId),
    } : undefined,
    deletionLedger: tenantConstraintsReady ? {
      async list(): Promise<DeletionLedgerEntry[]> {
        const r = await pool.query('SELECT tenant_id, erased_at FROM foundation_deletion_ledger ORDER BY erased_at');
        return r.rows.map((row: any) => ({ tenantId: row.tenant_id, erasedAt: new Date(row.erased_at) }));
      },
    } : undefined,
    beta: {
      async redeem(e) {
        // One statement and the entitlement PK arbitrate concurrent redemption.
        // Never upsert over paid access, revocation or a previous campaign.
        await pool.query(`INSERT INTO foundation_entitlements
          (tenant_id,plan_id,status,current_period_end,cancel_at_period_end,provider_name,
           provider_subscription_ref,refunded_at,last_event_at,last_event_id,updated_at)
          SELECT $1,$2,$3,$4::timestamptz,$5::boolean,$6,$7,$8::timestamptz,$9::timestamptz,$10,$11::timestamptz
          WHERE EXISTS (SELECT 1 FROM foundation_tenants WHERE id=$1)
          ON CONFLICT (tenant_id) DO NOTHING`,
          [e.tenantId,e.planId,e.status,e.currentPeriodEnd,e.cancelAtPeriodEnd,e.providerName,
           e.providerSubscriptionRef,e.refundedAt,e.lastEventAt,e.lastEventId,e.updatedAt]);
      },
    },
    tenants: {
      async create(t: Tenant) {
        await pool.query(
          'INSERT INTO foundation_tenants (id, company_name, created_at) VALUES ($1, $2, $3)',
          [t.id, t.companyName, t.createdAt],
        );
      },
      async getById(id: string) {
        const { rows } = await pool.query('SELECT * FROM foundation_tenants WHERE id = $1', [id]);
        const r = rows[0];
        return r ? { id: r.id, companyName: r.company_name, createdAt: asDate(r.created_at) } : null;
      },
    },
    users: {
      async create(u: User) {
        // Email is stored lowercased so the UNIQUE constraint enforces the
        // same case-insensitive uniqueness the memory driver applies.
        try {
          await pool.query(
            'INSERT INTO foundation_users (id, tenant_id, email, password_hash, created_at, signup_ref) VALUES ($1, $2, $3, $4, $5, $6)',
            [u.id, u.tenantId, u.email.toLowerCase(), u.passwordHash, u.createdAt, u.signupRef ?? null],
          );
        } catch (err: any) {
          if (err?.code === '23505') throw new Error('email_already_registered');
          throw err;
        }
      },
      async getByEmail(email: string) {
        const { rows } = await pool.query('SELECT * FROM foundation_users WHERE email = $1', [email.toLowerCase()]);
        const r = rows[0];
        return r ? { id: r.id, tenantId: r.tenant_id, email: r.email, passwordHash: r.password_hash, createdAt: asDate(r.created_at), signupRef: r.signup_ref ?? null } : null;
      },
      async getById(id: string) {
        const { rows } = await pool.query('SELECT * FROM foundation_users WHERE id = $1', [id]);
        const r = rows[0];
        return r ? { id: r.id, tenantId: r.tenant_id, email: r.email, passwordHash: r.password_hash, createdAt: asDate(r.created_at), signupRef: r.signup_ref ?? null } : null;
      },
    },
    mfaEmail: {
      async put(rec: MfaEmailCode) {
        await pool.query(
          `INSERT INTO foundation_mfa_email_codes (user_id, tenant_id, email, code_hash, attempts, issued_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (user_id) DO UPDATE SET tenant_id=$2, email=$3, code_hash=$4, attempts=$5, issued_at=$6, expires_at=$7`,
          [rec.userId, rec.tenantId, rec.email, rec.codeHash, rec.attempts, rec.issuedAt, rec.expiresAt],
        );
      },
      async get(userId) {
        const { rows } = await pool.query('SELECT * FROM foundation_mfa_email_codes WHERE user_id = $1', [userId]);
        const r = rows[0];
        return r ? {
          userId: r.user_id, tenantId: r.tenant_id, email: r.email, codeHash: r.code_hash,
          attempts: Number(r.attempts ?? 0), issuedAt: asDate(r.issued_at), expiresAt: asDate(r.expires_at),
        } : null;
      },
      async consumeIfMatches(userId, codeHash, now) {
        const { rows } = await pool.query(
          'DELETE FROM foundation_mfa_email_codes WHERE user_id = $1 AND code_hash = $2 AND expires_at > $3 RETURNING user_id',
          [userId, codeHash, now],
        );
        return rows.length === 1;
      },
      async recordFailure(userId) {
        const { rows } = await pool.query(
          'UPDATE foundation_mfa_email_codes SET attempts = attempts + 1 WHERE user_id = $1 RETURNING attempts',
          [userId],
        );
        return Number(rows[0]?.attempts ?? 0);
      },
      async delete(userId) { await pool.query('DELETE FROM foundation_mfa_email_codes WHERE user_id = $1', [userId]); },
    },
    mfa: {
      async get(userId) {
        const { rows } = await pool.query('SELECT * FROM foundation_mfa WHERE user_id = $1', [userId]);
        const r = rows[0];
        return r ? {
          userId: r.user_id, tenantId: r.tenant_id, secretEnc: r.secret_enc,
          enabled: r.enabled, recoveryHashes: Array.isArray(r.recovery_hashes) ? r.recovery_hashes : [],
          lastTotpCounter: Number(r.last_totp_counter ?? -1),
          enrolledAt: r.enrolled_at ? asDate(r.enrolled_at) : null, updatedAt: asDate(r.updated_at),
        } : null;
      },
      async put(m: MfaRecord) {
        await pool.query(
          `INSERT INTO foundation_mfa (user_id, tenant_id, secret_enc, enabled, recovery_hashes, enrolled_at, updated_at, last_totp_counter)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (user_id) DO UPDATE SET secret_enc=$3, enabled=$4, recovery_hashes=$5, enrolled_at=$6, updated_at=$7, last_totp_counter=$8`,
          [m.userId, m.tenantId, m.secretEnc, m.enabled, JSON.stringify(m.recoveryHashes), m.enrolledAt, m.updatedAt, m.lastTotpCounter],
        );
      },
      async delete(userId) { await pool.query('DELETE FROM foundation_mfa WHERE user_id = $1', [userId]); },
      async consumeRecoveryCode(userId, hash) {
        const { rows } = await pool.query(
          `UPDATE foundation_mfa
             SET recovery_hashes = COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements_text(recovery_hashes) AS x WHERE x <> $2), '[]'::jsonb),
                 updated_at = now()
           WHERE user_id = $1 AND recovery_hashes ? $2
           RETURNING user_id`,
          [userId, hash],
        );
        return rows.length === 1;
      },
      async stampTotpCounter(userId, counter) {
        const { rows } = await pool.query(
          'UPDATE foundation_mfa SET last_totp_counter = $2, updated_at = now() WHERE user_id = $1 AND last_totp_counter < $2 RETURNING user_id',
          [userId, counter],
        );
        return rows.length === 1;
      },
    },
    sessions: {
      async create(s: Session) {
        await pool.query(
          'INSERT INTO foundation_sessions (id, user_id, tenant_id, token_hash, expires_at, created_at, mfa_verified, pending_mfa) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
          [s.id, s.userId, s.tenantId, s.tokenHash, s.expiresAt, s.createdAt, Boolean(s.mfaVerified), Boolean(s.pendingMfa)],
        );
      },
      async update(s: Session) {
        await pool.query(
          'UPDATE foundation_sessions SET mfa_verified=$2, pending_mfa=$3, expires_at=$4 WHERE id=$1',
          [s.id, Boolean(s.mfaVerified), Boolean(s.pendingMfa), s.expiresAt],
        );
      },
      async getByTokenHash(tokenHash: string) {
        const { rows } = await pool.query('SELECT * FROM foundation_sessions WHERE token_hash = $1', [tokenHash]);
        const r = rows[0];
        return r ? {
          id: r.id, userId: r.user_id, tenantId: r.tenant_id, tokenHash: r.token_hash,
          expiresAt: asDate(r.expires_at), createdAt: asDate(r.created_at),
          mfaVerified: Boolean(r.mfa_verified), pendingMfa: Boolean(r.pending_mfa),
        } : null;
      },
      async delete(id: string) {
        await pool.query('DELETE FROM foundation_sessions WHERE id = $1', [id]);
      },
      async pruneExpired(now: Date) {
        const r = await pool.query('DELETE FROM foundation_sessions WHERE expires_at < $1', [now]);
        return r.rowCount ?? 0;
      },
    },
    entitlements: {
      async get(tenantId: string) {
        const { rows } = await pool.query('SELECT * FROM foundation_entitlements WHERE tenant_id = $1', [tenantId]);
        const r = rows[0];
        if (!r) return null;
        return {
          tenantId: r.tenant_id,
          planId: r.plan_id,
          status: r.status,
          currentPeriodEnd: asDateOrNull(r.current_period_end),
          cancelAtPeriodEnd: Boolean(r.cancel_at_period_end),
          providerName: r.provider_name,
          providerSubscriptionRef: r.provider_subscription_ref,
          refundedAt: asDateOrNull(r.refunded_at),
          lastEventAt: asDateOrNull(r.last_event_at),
          lastEventId: r.last_event_id ?? null,
          updatedAt: asDate(r.updated_at),
        };
      },
      async getByProviderRef(provider: string, ref: string) {
        const { rows } = await pool.query('SELECT * FROM foundation_entitlements WHERE provider_name = $1 AND provider_subscription_ref = $2', [provider, ref]);
        const r = rows[0];
        if (!r) return null;
        return {
          tenantId: r.tenant_id,
          planId: r.plan_id,
          status: r.status,
          currentPeriodEnd: asDateOrNull(r.current_period_end),
          cancelAtPeriodEnd: Boolean(r.cancel_at_period_end),
          providerName: r.provider_name,
          providerSubscriptionRef: r.provider_subscription_ref,
          refundedAt: asDateOrNull(r.refunded_at),
          lastEventAt: asDateOrNull(r.last_event_at),
          lastEventId: r.last_event_id ?? null,
          updatedAt: asDate(r.updated_at),
        };
      },
      async put(e: Entitlement) {
        await pool.query(
          `INSERT INTO foundation_entitlements
             (tenant_id, plan_id, status, current_period_end, cancel_at_period_end,
              provider_name, provider_subscription_ref, refunded_at, last_event_at, last_event_id, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           ON CONFLICT (tenant_id) DO UPDATE SET
             plan_id = EXCLUDED.plan_id, status = EXCLUDED.status,
             current_period_end = EXCLUDED.current_period_end,
             cancel_at_period_end = EXCLUDED.cancel_at_period_end,
             provider_name = EXCLUDED.provider_name,
             provider_subscription_ref = EXCLUDED.provider_subscription_ref,
             refunded_at = EXCLUDED.refunded_at,
             last_event_at = EXCLUDED.last_event_at,
             last_event_id = EXCLUDED.last_event_id,
             updated_at = EXCLUDED.updated_at`,
          [e.tenantId, e.planId, e.status, e.currentPeriodEnd, e.cancelAtPeriodEnd,
           e.providerName, e.providerSubscriptionRef, e.refundedAt, e.lastEventAt, e.lastEventId, e.updatedAt],
        );
      },
    },
    billingEvents: {
      async has(eventId: string) {
        const { rows } = await pool.query('SELECT 1 FROM foundation_billing_events WHERE event_id = $1', [eventId]);
        return rows.length > 0;
      },
      async record(e: BillingEventRecord) {
        // Recorded only after the state transition succeeded; a duplicate
        // delivery after a crash is idempotent via ON CONFLICT.
        await pool.query(
          `INSERT INTO foundation_billing_events (event_id, provider, type, tenant_id, occurred_at, received_at)
           VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (event_id) DO NOTHING`,
          [e.eventId, e.provider, e.type, e.tenantId, e.occurredAt, e.receivedAt],
        );
      },
    },
    usage: {
      async get(tenantId: string, periodKey: string) {
        const { rows } = await pool.query(
          'SELECT * FROM foundation_usage_counters WHERE tenant_id = $1 AND period_key = $2',
          [tenantId, periodKey],
        );
        return rows[0] ? toUsage(rows[0]) : { tenantId, periodKey, analyses: 0, serpapiLookups: 0 };
      },
      async increment(tenantId: string, periodKey: string, field: 'analyses' | 'serpapiLookups') {
        const col = USAGE_COLUMN[field];
        const { rows } = await pool.query(
          `INSERT INTO foundation_usage_counters (tenant_id, period_key, ${col}) VALUES ($1, $2, 1)
           ON CONFLICT (tenant_id, period_key) DO UPDATE SET ${col} = foundation_usage_counters.${col} + 1
           RETURNING *`,
          [tenantId, periodKey],
        );
        return toUsage(rows[0]);
      },
      async tryConsume(tenantId: string, periodKey: string, field: 'analyses' | 'serpapiLookups', limit: number) {
        const col = USAGE_COLUMN[field];
        await pool.query(
          'INSERT INTO foundation_usage_counters (tenant_id, period_key) VALUES ($1, $2) ON CONFLICT (tenant_id, period_key) DO NOTHING',
          [tenantId, periodKey],
        );
        // Conditional increment: the row lock serializes concurrent callers,
        // so exactly one wins the last unit under the limit.
        const { rows } = await pool.query(
          `UPDATE foundation_usage_counters SET ${col} = ${col} + 1
           WHERE tenant_id = $1 AND period_key = $2 AND ${col} < $3
           RETURNING *`,
          [tenantId, periodKey, limit],
        );
        if (rows[0]) return { allowed: true, counter: toUsage(rows[0]) };
        return { allowed: false, counter: await this.get(tenantId, periodKey) };
      },
      async grant(tenantId: string, periodKey: string, amount: number) {
        const add = Math.max(0, Math.trunc(amount) || 0);
        const { rows } = await pool.query(
          `INSERT INTO foundation_usage_counters (tenant_id, period_key, bonus_analyses) VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id, period_key) DO UPDATE SET bonus_analyses = foundation_usage_counters.bonus_analyses + $3
           RETURNING *`,
          [tenantId, periodKey, add],
        );
        return toUsage(rows[0]);
      },
      async release(tenantId: string, periodKey: string, field: 'analyses' | 'serpapiLookups') {
        const col = USAGE_COLUMN[field];
        await pool.query(
          'INSERT INTO foundation_usage_counters (tenant_id, period_key) VALUES ($1, $2) ON CONFLICT (tenant_id, period_key) DO NOTHING',
          [tenantId, periodKey],
        );
        const { rows } = await pool.query(
          `UPDATE foundation_usage_counters SET ${col} = GREATEST(${col} - 1, 0)
           WHERE tenant_id = $1 AND period_key = $2
           RETURNING *`,
          [tenantId, periodKey],
        );
        return toUsage(rows[0]);
      },
    },
    profiles: {
      async get(tenantId: string) {
        const { rows } = await pool.query('SELECT * FROM foundation_profiles WHERE tenant_id = $1', [tenantId]);
        const r = rows[0];
        if (!r) return null;
        return {
          tenantId: r.tenant_id,
          profile: typeof r.profile === 'string' ? JSON.parse(r.profile) : r.profile,
          updatedAt: asDate(r.updated_at),
        };
      },
      async put(p: TenantProfile) {
        await pool.query(
          `INSERT INTO foundation_profiles (tenant_id, profile, updated_at) VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id) DO UPDATE SET profile = EXCLUDED.profile, updated_at = EXCLUDED.updated_at`,
          [p.tenantId, JSON.stringify(p.profile), p.updatedAt],
        );
      },
      async delete(tenantId: string) {
        await pool.query('DELETE FROM foundation_profiles WHERE tenant_id = $1', [tenantId]);
      },
      async listMorningEmailOptIns() {
        const { rows } = await pool.query(`SELECT * FROM foundation_profiles WHERE profile->'morningEmail'->>'optedIn' = 'true'`);
        return rows.map((r: any) => ({ tenantId: r.tenant_id, profile: typeof r.profile === 'string' ? JSON.parse(r.profile) : r.profile, updatedAt: asDate(r.updated_at) }));
      },
    },
    applications: {
      async create(a: BidApplication) {
        await pool.query(
          `INSERT INTO foundation_applications (id, tenant_id, tender_ref, title, state, requirements, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [a.id, a.tenantId, a.tenderRef, a.title, a.state, JSON.stringify(a.requirements), a.createdAt, a.updatedAt],
        );
      },
      async getById(tenantId: string, id: string) {
        const { rows } = await pool.query(
          'SELECT * FROM foundation_applications WHERE tenant_id = $1 AND id = $2',
          [tenantId, id],
        );
        return rows[0] ? toApplication(rows[0]) : null;
      },
      async listByTenant(tenantId: string) {
        const { rows } = await pool.query(
          'SELECT * FROM foundation_applications WHERE tenant_id = $1 ORDER BY updated_at DESC',
          [tenantId],
        );
        return rows.map(toApplication);
      },
      async delete(tenantId: string, id: string) {
        await pool.query('DELETE FROM foundation_applications WHERE tenant_id = $1 AND id = $2', [tenantId, id]);
      },
      async put(a: BidApplication) {
        await pool.query(
          `UPDATE foundation_applications SET tender_ref = $3, title = $4, state = $5, requirements = $6, updated_at = $7
           WHERE tenant_id = $1 AND id = $2`,
          [a.tenantId, a.id, a.tenderRef, a.title, a.state, JSON.stringify(a.requirements), a.updatedAt],
        );
      },
    },
    stats: {
      async paidClients() {
        const ents = await pool.query(`SELECT e.*, t.company_name, (SELECT u.email FROM foundation_users u WHERE u.tenant_id = e.tenant_id ORDER BY u.created_at LIMIT 1) AS email
          FROM foundation_entitlements e LEFT JOIN foundation_tenants t ON t.id = e.tenant_id`);
        const evs = await pool.query('SELECT * FROM foundation_billing_events ORDER BY occurred_at DESC');
        return ents.rows.map((r: any) => ({
          entitlement: {
            tenantId: r.tenant_id, planId: r.plan_id, status: r.status, currentPeriodEnd: asDateOrNull(r.current_period_end),
            cancelAtPeriodEnd: Boolean(r.cancel_at_period_end), providerName: r.provider_name, providerSubscriptionRef: r.provider_subscription_ref,
            refundedAt: asDateOrNull(r.refunded_at), lastEventAt: asDateOrNull(r.last_event_at), lastEventId: r.last_event_id ?? null, updatedAt: asDate(r.updated_at),
          },
          email: r.email ?? null, companyName: r.company_name ?? null,
          events: evs.rows.filter((x: any) => x.tenant_id === r.tenant_id).map((x: any) => ({ eventId: x.event_id, provider: x.provider, type: x.type, occurredAt: asDate(x.occurred_at), receivedAt: asDate(x.received_at) })),
        }));
      },
      async overview(periodKey: string) {
        const counts = await pool.query(
          `SELECT (SELECT count(*)::int FROM foundation_tenants) AS tenants,
                  (SELECT count(*)::int FROM foundation_users) AS users`,
        );
        const ent = await pool.query(
          `SELECT coalesce(status, 'none') AS status, count(*)::int AS n
           FROM foundation_entitlements GROUP BY 1`,
        );
        const usageRows = await pool.query(
          `SELECT coalesce(sum(analyses), 0)::int AS analyses,
                  coalesce(sum(serpapi_lookups), 0)::int AS serpapi_lookups
           FROM foundation_usage_counters WHERE period_key = $1`,
          [periodKey],
        );
        const entitlementsByStatus: Record<string, number> = {};
        for (const row of ent.rows) entitlementsByStatus[row.status] = row.n;
        return {
          tenants: counts.rows[0].tenants,
          users: counts.rows[0].users,
          entitlementsByStatus,
          usage: {
            analyses: usageRows.rows[0].analyses,
            serpapiLookups: usageRows.rows[0].serpapi_lookups,
          },
        };
      },
    },
  };
}
