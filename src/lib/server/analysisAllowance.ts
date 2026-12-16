/**
 * Operator analysis allowance: a bounded, audited top-up for one named account.
 *
 * The usage counter is the record of what an account actually consumed, so a
 * top-up never rewrites it. A grant adds a bonus to the same period the account
 * is consuming from, and every allowance check adds that bonus to the plan's
 * included analyses. That keeps three things true at once:
 *  - usage history stays exactly as it happened (nothing is set back to zero),
 *  - the entitlement row, plan and billing are never touched by a grant,
 *  - a grant is bounded (per grant and per period) and attributed to the
 *    operator who made it in the server log.
 *
 * The account is always resolved server-side from the email: the caller cannot
 * name a tenant, a plan, a period or a counter, only an account and an amount.
 */
import {
  bonusAnalysesOf,
  currentPeriodKey,
  entitlementStatus,
  freemiumBaselineApplies,
  includedAnalysesFor,
  usagePeriodKey,
} from './entitlement';
import type { FoundationConfig } from './config';
import type { FoundationRepos } from './repos/types';

/** The most one grant may add, so a mistyped amount cannot open a plan. */
export const MAX_GRANT_ANALYSES = 20;
/** The most bonus analyses one period may hold, however many grants are made. */
export const MAX_BONUS_PER_PERIOD = 60;

export type AllowanceRefusal =
  | 'valid_email_required'
  | 'whole_number_of_analyses_required'
  | 'amount_out_of_range'
  | 'confirmation_must_name_the_account'
  | 'account_not_found'
  | 'period_bonus_cap_reached';

export interface AllowanceSnapshot {
  email: string;
  /** The usage bucket the account is consuming from right now (e.g. '2026-12'). */
  periodKey: string;
  /** Analyses consumed this period. Never changed by a grant. */
  used: number;
  /** What the account's own plan includes this period, before any grant. */
  included: number;
  /** Operator-granted extra analyses for this period. */
  bonus: number;
  remaining: number;
  planId: string | null;
  status: string;
}

interface Resolved {
  tenantId: string;
  email: string;
  periodKey: string;
  entitlement: Awaited<ReturnType<FoundationRepos['entitlements']['get']>>;
}

async function resolveAccount(
  repos: FoundationRepos,
  config: FoundationConfig,
  email: unknown,
  now: Date,
): Promise<Resolved | null> {
  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!address.includes('@')) return null;
  const user = await repos.users.getByEmail(address).catch(() => null);
  if (!user) return null;
  const entitlement = await repos.entitlements.get(user.tenantId).catch(() => null);
  const onFreemium = freemiumBaselineApplies(entitlement, config, now);
  return {
    tenantId: user.tenantId,
    email: user.email,
    periodKey: onFreemium ? currentPeriodKey(now) : usagePeriodKey(entitlement, now),
    entitlement,
  };
}

async function snapshotOf(
  repos: FoundationRepos,
  config: FoundationConfig,
  account: Resolved,
  now: Date,
): Promise<AllowanceSnapshot> {
  const usage = await repos.usage.get(account.tenantId, account.periodKey);
  const included = includedAnalysesFor(account.entitlement, config, now);
  const bonus = bonusAnalysesOf(usage);
  return {
    email: account.email,
    periodKey: account.periodKey,
    used: usage.analyses,
    included,
    bonus,
    remaining: Math.max(0, included + bonus - usage.analyses),
    planId: account.entitlement?.planId ?? null,
    status: entitlementStatus(account.entitlement, config, now),
  };
}

/** One account's allowance right now, or null when no account has that email. */
export async function allowanceFor(
  repos: FoundationRepos,
  config: FoundationConfig,
  email: unknown,
  now: Date = new Date(),
): Promise<AllowanceSnapshot | null> {
  const account = await resolveAccount(repos, config, email, now);
  return account ? snapshotOf(repos, config, account, now) : null;
}

export type GrantResult =
  | { ok: true; amount: number; before: AllowanceSnapshot; after: AllowanceSnapshot }
  | { ok: false; error: AllowanceRefusal; account?: { email: string } };

/**
 * Grant `amount` extra analyses to the account with `email`, for the period it
 * is consuming from now. The confirmation must repeat the account's own email,
 * so a mistyped address cannot top up the wrong tester.
 */
export async function grantAnalyses(
  repos: FoundationRepos,
  config: FoundationConfig,
  input: { email?: unknown; amount?: unknown; confirmation?: unknown },
  now: Date = new Date(),
): Promise<GrantResult> {
  const amount = typeof input.amount === 'number' ? input.amount : Number(input.amount);
  if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount < 1) {
    return { ok: false, error: 'whole_number_of_analyses_required' };
  }
  if (amount > MAX_GRANT_ANALYSES) return { ok: false, error: 'amount_out_of_range' };

  const account = await resolveAccount(repos, config, input.email, now);
  if (!account) return { ok: false, error: 'account_not_found' };

  const confirmation = typeof input.confirmation === 'string' ? input.confirmation.trim().toLowerCase() : '';
  if (confirmation !== account.email.toLowerCase()) {
    return { ok: false, error: 'confirmation_must_name_the_account', account: { email: account.email } };
  }

  const before = await snapshotOf(repos, config, account, now);
  if (before.bonus + amount > MAX_BONUS_PER_PERIOD) return { ok: false, error: 'period_bonus_cap_reached' };

  await repos.usage.grant(account.tenantId, account.periodKey, amount);
  const after = await snapshotOf(repos, config, account, now);
  return { ok: true, amount, before, after };
}
