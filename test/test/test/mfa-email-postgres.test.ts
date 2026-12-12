/**
 * The emailed second-factor store on the real Postgres SQL path.
 *
 * The in-memory suite proves the rules; pg-mem runs the statements the driver
 * actually issues, so a broken DELETE/ON CONFLICT would fail here instead of in
 * production. Production runs STORE=postgres with the account-deletion flag
 * off, so this table must work without any tenant foreign keys.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb } from 'pg-mem';
import { ensurePostgresSchema, createPostgresRepos } from '../src/lib/server/repos/postgres';
import { issueEmailCode, verifyEmailCode } from '../src/lib/server/mfaEmail';

const NOW = new Date('2026-12-12T10:00:00Z');

async function pool() {
  const db = newDb();
  const p = new (db.adapters.createPg().Pool)();
  await ensurePostgresSchema(p);
  await p.query('INSERT INTO foundation_tenants (id, company_name, created_at) VALUES ($1,$2,$3)', ['t-pg', 'PG Co', NOW]);
  return p;
}

test('a code is issued, replaced, consumed once and never stored in clear', async () => {
  const p = await pool();
  try {
    const repos = createPostgresRepos(p as any);
    const store = repos.mfaEmail;
    assert.ok(store, 'the Postgres driver offers the email-code store');

    const first = await issueEmailCode(repos, { userId: 'u-pg', tenantId: 't-pg', email: 'u@example.invalid' }, NOW);
    const row = await p.query('SELECT code_hash, attempts, email FROM foundation_mfa_email_codes WHERE user_id=$1', ['u-pg']);
    assert.equal(row.rows.length, 1);
    assert.equal(row.rows[0].email, 'u@example.invalid');
    assert.ok(!String(row.rows[0].code_hash).includes(first.code), 'only the digest is stored');

    const second = await issueEmailCode(repos, { userId: 'u-pg', tenantId: 't-pg', email: 'u@example.invalid' }, NOW);
    const stale = await verifyEmailCode(repos, 'u-pg', first.code, NOW);
    assert.equal(stale.ok, false, 'issuing a new code replaced the old one');

    const ok = await verifyEmailCode(repos, 'u-pg', second.code, NOW);
    assert.equal(ok.ok, true);
    const left = await p.query('SELECT count(*)::int AS n FROM foundation_mfa_email_codes WHERE user_id=$1', ['u-pg']);
    assert.equal(left.rows[0].n, 0, 'the used code is gone');

    const reuse = await verifyEmailCode(repos, 'u-pg', second.code, NOW);
    assert.equal(reuse.ok, false);
    assert.equal(reuse.outcome, 'missing');
  } finally { await p.end(); }
});

test('wrong attempts are counted, the cap destroys the code, expiry is enforced', async () => {
  const p = await pool();
  try {
    const repos = createPostgresRepos(p as any);
    const { code } = await issueEmailCode(repos, { userId: 'u-pg2', tenantId: 't-pg', email: 'u2@example.invalid' }, NOW);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 1; i <= 4; i++) {
      const r = await verifyEmailCode(repos, 'u-pg2', wrong, NOW);
      assert.equal(r.outcome, 'wrong');
      const row = await p.query('SELECT attempts FROM foundation_mfa_email_codes WHERE user_id=$1', ['u-pg2']);
      assert.equal(Number(row.rows[0].attempts), i, 'each wrong try is recorded');
    }
    const fifth = await verifyEmailCode(repos, 'u-pg2', wrong, NOW);
    assert.equal(fifth.outcome, 'exhausted');
    const gone = await p.query('SELECT count(*)::int AS n FROM foundation_mfa_email_codes WHERE user_id=$1', ['u-pg2']);
    assert.equal(gone.rows[0].n, 0);

    const late = await issueEmailCode(repos, { userId: 'u-pg3', tenantId: 't-pg', email: 'u3@example.invalid' }, NOW);
    const expired = await verifyEmailCode(repos, 'u-pg3', late.code, new Date(NOW.getTime() + 11 * 60 * 1000));
    assert.equal(expired.outcome, 'expired');
  } finally { await p.end(); }
});
