/**
 * Why an operator may not remove an account. Kept as a pure function so the two
 * refusal rules are testable without an HTTP round trip: the route still
 * enforces them server-side, and the panel's confirm step is only a courtesy.
 */
export type RemovalBlock = 'cannot_remove_own_account' | 'last_admin_account' | null;

export function removalBlockReason(input: {
  targetUserId: string;
  actorUserId: string;
  targetIsAdmin: boolean;
  /** Admins other than the target that still resolve to an account. */
  otherExistingAdminCount: number;
}): RemovalBlock {
  if (input.targetUserId === input.actorUserId) return 'cannot_remove_own_account';
  // An administrator removing the last administrator would leave nobody able to
  // run the operator surface, so it is refused rather than warned about.
  if (input.targetIsAdmin && input.otherExistingAdminCount === 0) return 'last_admin_account';
  return null;
}
