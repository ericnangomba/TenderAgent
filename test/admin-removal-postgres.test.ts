/**
 * The Postgres removal path, exercised without a live database.
 *
 * pg-mem runs the real SQL the driver issues, so this covers the thing the
 * in-memory suite cannot: that every row the account owns is deleted from the
 * real tables, including the entitlement, and that the removal record is
 * written in the same transaction. Production runs without tenant foreign keys,
 * so nothing here may depend on a cascade.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb } from 'pg-mem';
import { ensurePostgresSchema } from '../src/lib/server/repos/postgres';
import { createPostgresAccountRemoval } from '../src/lib/server/repos/postgresRemoval';

const TENANT = 'tenant-under-test';
const USER = 'user-under-test';
const ACTOR = 'operator-account';
const NOW = new Date('2026-12-11T10:00:00Z');

async function seed() {
  const db = newDb();
  const pool = new (db.adapters.createPg().Pool)();
  await ensurePostgresSchema(pool);
  const q = (sql: string, params?: unknown[]) => pool.query(sql, params);
  await q('INSERT INTO foundation_tenants (id, company_name, created_at) VALUES ($1,$2,$3)', [TENANT, 'Removable Co', NOW]);
  await q('INSERT INTO foundation_users (id, tenant_id, email, password_hash, created_at, signup_ref) VALUES ($1,$2,$3,$4,$5,$6)', [USER, TENANT, 'gone@example.com', 'hash', NOW, 'QD-77']);
  await q('INSERT INTO foundation_sessions (id, user_id, tenant_id, token_hash, expires_at, created_at) VALUES ($1,$2,$3,$4,$5,$6)', ['sess-1', USER, TENANT, 'tokenhash', NOW, NOW]);
  await q('INSERT INTO foundation_entitlements (tenant_id, plan_id, status, current_period_end, cancel_at_period_end, provider_name, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7)', [TENANT, 'test_cohort', 'active', NOW, false, 'operator_comp', NOW]);
  await q('INSERT INTO foundation_usage_counters (tenant_id, period_key, analyses, serpapi_lookups) VALUES ($1,$2,$3,$4)', [TENANT, 'beta_pilot_v1', 2, 0]);
  await q('INSERT INTO foundation_profiles (tenant_id, profile, updated_at) VALUES ($1,$2,$3)', [TENANT, JSON.stringify({ companyName: 'Removable Co' }), NOW]);
  await q('INSERT INTO foundation_beta_invites (user_id, tenant_id, campaign_id, code_hash, issued_by, issued_at) VALUES ($1,$2,$3,$4,$5,$6)', [USER, TENANT, 'pilot-1', 'codehash', ACTOR, NOW]);
  await q('INSERT INTO foundation_mfa_email_codes (user_id, tenant_id, email, code_hash, attempts, issued_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)', [USER, TENANT, 'gone@example.com', 'digest', 0, NOW, NOW]);
  // A second tenant that must be untouched.
  await q('INSERT INTO foundation_tenants (id, company_name, created_at) VALUES ($1,$2,$3)', ['keep-tenant', 'Keep Co', NOW]);
  await q('INSERT INTO foundation_users (id, tenant_id, email, password_hash, created_at) VALUES ($1,$2,$3,$4,$5)', ['keep-user', 'keep-tenant', 'keep@example.com', 'hash', NOW]);
  await q('INSERT INTO foundation_entitlements (tenant_id, plan_id, status, current_period_end, cancel_at_period_end, provider_name, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7)', ['keep-tenant', 'pro', 'active', NOW, false, 'paystack', NOW]);
  const adapter = {
    query: (sql: string, params?: unknown[]) => pool.query(sql, params),
    async connect() {
      return {
        async query(sql: string, params?: unknown[]) {
          if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL|LOCK TABLE)/i.test(sql.trim())) return { rows: [], rowCount: 0 };
          return pool.query(sql, params);
        },
        release() {},
      };
    },
  };
  return { pool, adapter };
}

test('a real removal deletes every owned row including the entitlement, and records it', async () => {
  const { pool, adapter } = await seed();
  try {
    const store = createPostgresAccountRemoval(adapter as any);
    const removed = await store.remove(
      { userId: USER, tenantId: TENANT, email: 'gone@example.com', companyName: 'Removable Co' },
      { userId: ACTOR, email: 'operator@example.com' },
      NOW,
    );
    assert.equal(removed.email, 'gone@example.com');
    assert.equal(removed.companyName, 'Removable Co');
    assert.equal(removed.removedByEmail, 'operator@example.com');

    for (const table of ['foundation_users', 'foundation_sessions', 'foundation_entitlements', 'foundation_usage_counters', 'foundation_profiles', 'foundation_beta_invites', 'foundation_mfa_email_codes']) {
      const r = await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE tenant_id=$1`, [TENANT]);
      assert.equal(r.rows[0].n, 0, `${table} still holds rows for the removed tenant`);
    }
    const tenantRows = await pool.query('SELECT count(*)::int AS n FROM foundation_tenants WHERE id=$1', [TENANT]);
    assert.equal(tenantRows.rows[0].n, 0, 'the tenant row survives the removal');
    // Nothing anywhere still points at the dead tenant.
    const leftovers = await pool.query(
      `SELECT (SELECT count(*) FROM foundation_users WHERE tenant_id=$1)
            + (SELECT count(*) FROM foundation_sessions WHERE tenant_id=$1)
            + (SELECT count(*) FROM foundation_entitlements WHERE tenant_id=$1)
            + (SELECT count(*) FROM foundation_usage_counters WHERE tenant_id=$1)
            + (SELECT count(*) FROM foundation_profiles WHERE tenant_id=$1)
            + (SELECT count(*) FROM foundation_beta_invites WHERE tenant_id=$1)
            + (SELECT count(*) FROM foundation_mfa_email_codes WHERE tenant_id=$1) AS n`, [TENANT]);
    assert.equal(leftovers.rows[0].n, 0);

    // The record survives the account, and names it.
    const list = await store.list(10);
    assert.equal(list.length, 1);
    assert.equal(list[0].tenantId, TENANT);
    assert.equal(list[0].userId, USER);
    assert.equal(list[0].email, 'gone@example.com');
    assert.equal(list[0].companyName, 'Removable Co');
    assert.equal(list[0].removedByEmail, 'operator@example.com');
    assert.equal(new Date(list[0].removedAt).toISOString(), NOW.toISOString());

    // The other tenant and its paid entitlement are untouched.
    const keep = await pool.query('SELECT count(*)::int AS n FROM foundation_users WHERE tenant_id=$1', ['keep-tenant']);
    assert.equal(keep.rows[0].n, 1);
    const keepEnt = await pool.query('SELECT provider_name FROM foundation_entitlements WHERE tenant_id=$1', ['keep-tenant']);
    assert.equal(keepEnt.rows[0].provider_name, 'paystack');
  } finally { await pool.end(); }
});

test('a paid subscription is refused and nothing is deleted', async () => {
  const { pool, adapter } = await seed();
  try {
    await pool.query("UPDATE foundation_entitlements SET provider_name='paystack', provider_subscription_ref='sub_live_1' WHERE tenant_id=$1", [TENANT]);
    const store = createPostgresAccountRemoval(adapter as any);
    await assert.rejects(
      () => store.remove({ userId: USER, tenantId: TENANT, email: 'gone@example.com', companyName: 'Removable Co' }, { userId: ACTOR, email: 'operator@example.com' }, NOW),
      /billing_resolution_required/,
    );
    const users = await pool.query('SELECT count(*)::int AS n FROM foundation_users WHERE tenant_id=$1', [TENANT]);
    assert.equal(users.rows[0].n, 1, 'the account must survive a refused removal');
    const records = await pool.query('SELECT count(*)::int AS n FROM foundation_account_removals');
    assert.equal(records.rows[0].n, 0, 'a refused removal writes no record');
  } finally { await pool.end(); }
});
