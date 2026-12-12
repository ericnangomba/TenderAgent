/**
 * Email fallback for the second factor.
 *
 * Why: an admin who loses the authenticator app and has no recovery codes left
 * could not sign in at all. This module issues a 6-digit single-use code to the
 * account's own registered address and verifies it, alongside the authenticator
 * code and the recovery codes.
 *
 * Rules enforced here (the route adds transport and rate limits):
 * - 10-minute life, single use, one outstanding code per user: issuing a new
 *   code destroys the previous one.
 * - Only a SHA-256 digest of the code is stored, never the code itself. The
 *   digest is salted with the user ID, so a code issued to one account cannot
 *   be replayed against another.
 * - Five wrong attempts destroy the outstanding code; a new one must be issued.
 * - No code value is ever logged. The log sender records recipient and subject
 *   only.
 */
import { createHash, randomInt } from 'node:crypto';
import type { FoundationRepos } from './repos/types';
import type { OutboundEmail } from './email/sender';
import { SUPPORT_EMAIL } from '../supportContact';

export const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
export const EMAIL_CODE_TTL_MINUTES = 10;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;

export function generateEmailCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function hashEmailCode(userId: string, code: string): string {
  return createHash('sha256').update(`${userId}:${code.trim()}`).digest('hex');
}

/** e.g. er***@gmail.com - enough to recognise the mailbox, not enough to leak it. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return '***';
  const local = email.slice(0, at);
  const head = local.slice(0, Math.min(2, local.length));
  return `${head}***${email.slice(at)}`;
}

export function emailCodeMessage(to: string, code: string, minutes = EMAIL_CODE_TTL_MINUTES): OutboundEmail {
  return {
    to,
    // A bare no-reply address is one of the things junk filters dislike, and a
    // person who replies to a sign-in code deserves an answer: replies go to
    // the support inbox.
    replyTo: SUPPORT_EMAIL,
    subject: 'Your TenderAgent sign-in code',
    text: [
      `Your TenderAgent sign-in code is ${code}`,
      '',
      `It expires in ${minutes} minutes and works once.`,
      'If you did not try to sign in, ignore this email and change your password.',
    ].join('\n'),
  };
}

export type EmailCodeOutcome = 'ok' | 'wrong' | 'expired' | 'missing' | 'exhausted' | 'unavailable';

/** Replace any outstanding code for this account and return the new one.
 *  The plaintext code exists only in this return value and in the email. */
export async function issueEmailCode(
  repos: FoundationRepos,
  account: { userId: string; tenantId: string; email: string },
  now = new Date(),
): Promise<{ code: string; expiresAt: Date }> {
  const store = repos.mfaEmail;
  if (!store) throw new Error('mfa_email_unavailable');
  const code = generateEmailCode();
  const expiresAt = new Date(now.getTime() + EMAIL_CODE_TTL_MS);
  await store.put({
    userId: account.userId,
    tenantId: account.tenantId,
    email: account.email,
    codeHash: hashEmailCode(account.userId, code),
    attempts: 0,
    issuedAt: now,
    expiresAt,
  });
  return { code, expiresAt };
}

/** Single use: a correct code is destroyed by the same call that accepts it. */
export async function verifyEmailCode(
  repos: FoundationRepos,
  userId: string,
  code: string,
  now = new Date(),
): Promise<{ ok: boolean; outcome: EmailCodeOutcome }> {
  const store = repos.mfaEmail;
  if (!store) return { ok: false, outcome: 'unavailable' };
  if (!/^\d{6}$/.test(code)) return { ok: false, outcome: 'missing' };
  const rec = await store.get(userId);
  if (!rec) return { ok: false, outcome: 'missing' };
  if (rec.expiresAt.getTime() <= now.getTime()) {
    await store.delete(userId);
    return { ok: false, outcome: 'expired' };
  }
  if (await store.consumeIfMatches(userId, hashEmailCode(userId, code), now)) {
    return { ok: true, outcome: 'ok' };
  }
  const attempts = await store.recordFailure(userId);
  if (attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
    await store.delete(userId);
    return { ok: false, outcome: 'exhausted' };
  }
  return { ok: false, outcome: 'wrong' };
}
