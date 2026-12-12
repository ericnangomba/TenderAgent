/**
 * Operator removal of one account, in a single transaction.
 *
 * The removal record is written first and the account deleted after it, inside
 * the same transaction: a removal is either recorded and done, or not done at
 * all. Deleting the tenant cascades to the account's users, sessions, usage and
 * profile rows, so nothing of the account survives except the record naming it.
 *
 * No entitlement is created, changed or granted here. A paid entitlement is
 * refused rather than erased: money questions are not an operator button.
 */
import type { Pool, PoolClient } from 'pg';
import { randomBytes } from 'node:crypto';
import type { AccountRemoval } from './types';

export interface AccountRemovalStore {
  remove(target: { userId: string; tenantId: string; email: string; companyName: string }, actor: { userId: string; email: string }, now: Date): Promise<AccountRemoval>;
  list(limit: number): Promise<AccountRemoval[]>;
}

const asRemoval = (r: any): AccountRemoval => ({
  id: r.id,
  userId: r.user_id,
  tenantId: r.tenant_id,
  email: r.email,
  companyName: r.company_name || '',
  removedAt: new Date(r.removed_at),
  removedByUserId: r.removed_by_user_id,
  removedByEmail: r.removed_by_email,
});

export function createPostgresAccountRemoval(pool: Pool): AccountRemovalStore {
  const transaction = async <T>(fn: (db: PoolClient) => Promise<T>): Promise<T> => {
    const db = await pool.connect();
    try { await db.query('BEGIN'); const result = await fn(db); await db.query('COMMIT'); return result; }
    catch (error) { try { await db.query('ROLLBACK'); } catch { /* connection already gone */ } throw error; }
    finally { db.release(); }
  };

  return {
    async remove(target, actor, now) {
      return transaction(async db => {
        const tenant = await db.query('SELECT id FROM foundation_tenants WHERE id=$1 FOR UPDATE', [target.tenantId]);
        if (!tenant.rows.length) throw new Error('account_not_found');
        // A paid subscription belongs to the customer's billing relationship,
        // not to an operator button: refuse instead of silently erasing it.
        const paid = await db.query(
          `SELECT 1 FROM foundation_entitlements WHERE tenant_id=$1
             AND ((provider_name IS NOT NULL AND provider_name NOT IN ('mock','operator_comp'))
                  OR (provider_name IS NULL AND provider_subscription_ref IS NOT NULL))
           UNION ALL SELECT 1 FROM foundation_billing_events WHERE tenant_id=$1 AND provider NOT IN ('mock','operator_comp')`,
          [target.tenantId],
        );
        if (paid.rows.length) throw new Error('billing_resolution_required');
        const removal: AccountRemoval = {
          id: randomBytes(16).toString('hex'),
          userId: target.userId,
          tenantId: target.tenantId,
          email: target.email,
          companyName: target.companyName,
          removedAt: now,
          removedByUserId: actor.userId,
          removedByEmail: actor.email,
        };
        await db.query(
          `INSERT INTO foundation_account_removals
             (id,user_id,tenant_id,email,company_name,removed_at,removed_by_user_id,removed_by_email)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [removal.id, removal.userId, removal.tenantId, removal.email, removal.companyName, removal.removedAt, removal.removedByUserId, removal.removedByEmail],
        );
        // Production runs without the tenant foreign keys (they are only added
        // when account deletion is enabled, which production refuses), so the
        // account's own rows are removed explicitly rather than trusted to
        // cascade. Without this the login row survives and the removed person
        // can still sign in.
        const owned = [
          'DELETE FROM foundation_sessions WHERE tenant_id=$1',
          'DELETE FROM foundation_mfa WHERE tenant_id=$1',
          'DELETE FROM foundation_mfa_email_codes WHERE tenant_id=$1',
          'DELETE FROM foundation_profiles WHERE tenant_id=$1',
          'DELETE FROM foundation_usage_counters WHERE tenant_id=$1',
          'DELETE FROM foundation_billing_events WHERE tenant_id=$1',
          'DELETE FROM foundation_applications WHERE tenant_id=$1',
          'DELETE FROM foundation_beta_invites WHERE tenant_id=$1',
          // Only mock or operator_comp rows can reach here: a paid subscription
          // is refused above. Leaving the row behind would point a dead tenant
          // at a live entitlement.
          'DELETE FROM foundation_entitlements WHERE tenant_id=$1',
          'DELETE FROM foundation_users WHERE tenant_id=$1',
        ];
        for (const sql of owned) await db.query(sql, [target.tenantId]);
        await db.query('DELETE FROM foundation_tenants WHERE id=$1', [target.tenantId]);
        return removal;
      });
    },
    async list(limit) {
      const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
      const rows = (await pool.query(
        'SELECT id,user_id,tenant_id,email,company_name,removed_at,removed_by_user_id,removed_by_email FROM foundation_account_removals ORDER BY removed_at DESC, id DESC LIMIT $1',
        [bounded],
      )).rows;
      return rows.map(asRemoval);
    },
  };
}
