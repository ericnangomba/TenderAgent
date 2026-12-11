/** UI guidance only. The server remains the access and usage authority. */
import { SUPPORT_EMAIL } from '../supportContact';
export interface WorkspaceAccount {
  beta?: { redeemAvailable: boolean; endsAt: string | null };
  accountDeletionAvailable?: boolean;
  paymentsAvailable?: boolean;
  entitlement?: { effectiveStatus?: string; planId?: string | null; currentPeriodEnd?: string | null };
  freemium?: { includedAnalyses: number; resetsAt: string } | null;
  usage?: { analyses: number; serpapiLookups: number };
  allowances?: { includedAnalyses: number; includedSerpapiLookups: number } | null;
}
export function toolsAvailable(account: WorkspaceAccount | null, isAdmin = false, now = Date.now()): boolean {
  if (isAdmin) return true;
  // Freemium baseline: every signed-in account gets its free monthly analyses.
  if (account?.freemium) return (account.usage?.analyses ?? 0) < account.freemium.includedAnalyses;
  if (account?.entitlement?.effectiveStatus !== 'active') return false;
  const end = account.entitlement.currentPeriodEnd;
  return Boolean(end && Number.isFinite(Date.parse(end)) && now < Date.parse(end));
}
/**
 * 'pending' means we have not read the account yet: the UI must show a plain
 * loading state and must never describe the account (no plan, no subscription)
 * before the server has answered.
 */
export type AccessTone = 'pending' | 'blocked' | 'ok';

export function accessGuidance(account: WorkspaceAccount | null, failed = false): { title: string; body: string; tone: AccessTone } {
  if (!account) {
    return failed
      ? { title: 'Access could not be checked', body: 'Analysis tools stay locked until access is confirmed. Retry the access check. You can still complete your company information.', tone: 'blocked' }
      : { title: 'Checking your access', body: 'You can complete your company information while we check your account.', tone: 'pending' };
  }
  if (account.freemium) {
    const included = account.freemium.includedAnalyses;
    const used = account.usage?.analyses ?? 0;
    if (used < included) return { title: 'Free plan', body: `You have ${included - used} of ${included} free analyses left this month. Use public or synthetic tender documents only.`, tone: 'ok' };
    return { title: `You have used your ${included} free analyses this month`, body: 'Your free analyses reset on the first of next month. A paid plan with more analyses is planned; payments are not connected yet, so no payment can be taken here.', tone: 'blocked' };
  }
  return { title: 'Please subscribe to get access to tools', body: `Analysis tools need an active subscription. You can complete your company information now. Paid subscriptions are not connected yet, so no payment can be taken here. Contact ${SUPPORT_EMAIL} about access.`, tone: 'blocked' };
}
