/**
 * Emailed second factor: the third option on the two-factor screen.
 *
 * Rules under test: a code goes only to the account's own address, works once,
 * expires after ten minutes, dies after five wrong attempts, and a newly issued
 * code replaces the previous one. The option is refused, not faked, when no
 * delivering sender is configured. Also covers the operator escape hatch:
 * ADMIN_MFA_ENFORCED=false lets an enrolled admin sign in with the password
 * alone, which is what its config comment always claimed.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup, type TestApp } from './helpers';
import { totpCode } from '../src/lib/server/totp';
import { createMemoryRepos } from '../src/lib/server/repos/memory';
import { issueEmailCode, verifyEmailCode, maskEmail } from '../src/lib/server/mfaEmail';
import type { EmailSender, OutboundEmail, SendResult } from '../src/lib/server/email/sender';

class TestSender implements EmailSender {
  readonly deliverable = true;
  readonly outbox: OutboundEmail[] = [];
  async send(message: OutboundEmail): Promise<SendResult> {
    this.outbox.push(message);
    return { ok: true, id: `test-${this.outbox.length}` };
  }
}

const lastCode = (sender: TestSender): string => {
  const body = sender.outbox[sender.outbox.length - 1]?.text ?? '';
  const match = body.match(/\b(\d{6})\b/);
  assert.ok(match, 'the email carries a 6-digit code');
  return match![1];
};

let t: TestApp;
let sender: TestSender;
before(async () => {
  sender = new TestSender();
  t = await startTestApp({ adminMfaEnforced: true, authRateLimit: { maxAttempts: 500, windowMs: 60000 } }, undefined, undefined, undefined, undefined, sender);
});
after(async () => { await stopTestApp(t); });

async function post(path: string, cookie: string, body: object = {}) {
  const res = await fetch(`${t.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
  return { status: res.status, setCookie: res.headers.get('set-cookie') || '', json: await res.json().catch(() => null) };
}

/** Sign up an admin, enrol the authenticator, return the account. */
async function enrolledAdmin(email: string) {
  const account = await signup(t.baseUrl, email);
  t.foundation.config.adminUserIds.push(account.userId);
  const start = await post('/api/auth/mfa/enroll/start', account.cookie);
  const confirm = await post('/api/auth/mfa/enroll/confirm', account.cookie, { code: totpCode(start.json.manualKey, Date.now()) });
  assert.equal(confirm.status, 200);
  return account;
}

test('an emailed code completes sign-in, names the mailbox and works once', async () => {
  const account = await enrolledAdmin('email-mfa-1@example.invalid');
  const login = await post('/api/auth/login', '', { email: 'email-mfa-1@example.invalid', password: 'correct horse 9' });
  assert.equal(login.json.mfaRequired, true);
  assert.equal(login.json.emailCodeAvailable, true);
  assert.equal(login.json.emailHint, maskEmail('email-mfa-1@example.invalid'), 'the screen can name the mailbox without exposing it');
  assert.ok(!String(login.json.emailHint).includes('mfa-1@'), 'the local part is not shown in full');

  const pending = login.setCookie.split(';')[0];
  const sent = await post('/api/auth/mfa/email/send', pending);
  assert.equal(sent.status, 200);
  assert.equal(sent.json.success, true);
  assert.equal(sent.json.email, maskEmail('email-mfa-1@example.invalid'));
  assert.equal(sent.json.expiresInMinutes, 10);
  assert.equal(sender.outbox[sender.outbox.length - 1].to, 'email-mfa-1@example.invalid', 'sent only to the registered address');
  assert.equal(sender.outbox[sender.outbox.length - 1].replyTo, 'tenderagent@jertinetech.co.za', 'replies reach the support inbox');

  const code = lastCode(sender);
  const verified = await post('/api/auth/mfa/verify', pending, { code });
  assert.equal(verified.status, 200);
  assert.equal(verified.json.via, 'email');
  const session = verified.setCookie.split(';')[0];
  const overview = await fetch(`${t.baseUrl}/api/admin/overview`, { headers: { cookie: session } });
  assert.equal(overview.status, 200, 'the emailed factor unlocks the admin surface');

  // Single use: the same code cannot complete a second sign-in.
  const again = await post('/api/auth/login', '', { email: 'email-mfa-1@example.invalid', password: 'correct horse 9' });
  const reuse = await post('/api/auth/mfa/verify', again.setCookie.split(';')[0], { code });
  assert.equal(reuse.status, 401);
  assert.equal(reuse.json.error, 'invalid_code');
  assert.ok(account.userId);
});

test('one code a minute per account: an immediate second request is refused', async () => {
  await enrolledAdmin('email-mfa-2@example.invalid');
  const login = await post('/api/auth/login', '', { email: 'email-mfa-2@example.invalid', password: 'correct horse 9' });
  const pending = login.setCookie.split(';')[0];
  const first = await post('/api/auth/mfa/email/send', pending);
  assert.equal(first.status, 200);
  const second = await post('/api/auth/mfa/email/send', pending);
  assert.equal(second.status, 429);
  assert.equal(second.json.error, 'too_many_attempts');
});

test('a wrong code counts against the outstanding code and five wrong tries destroy it', async () => {
  const repos = createMemoryRepos();
  const now = new Date('2026-12-12T10:00:00Z');
  await repos.tenants.create({ id: 't1', companyName: 'T1', createdAt: now });
  const { code } = await issueEmailCode(repos, { userId: 'u1', tenantId: 't1', email: 'u1@example.invalid' }, now);
  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 4; i++) {
    const r = await verifyEmailCode(repos, 'u1', wrong, now);
    assert.equal(r.ok, false);
    assert.equal(r.outcome, 'wrong');
  }
  const fifth = await verifyEmailCode(repos, 'u1', wrong, now);
  assert.equal(fifth.outcome, 'exhausted');
  const after = await verifyEmailCode(repos, 'u1', code, now);
  assert.equal(after.ok, false, 'the correct code is gone once the attempt cap is reached');
  assert.equal(after.outcome, 'missing');
});

test('a code expires after ten minutes and a new one replaces the old', async () => {
  const repos = createMemoryRepos();
  const now = new Date('2026-12-12T10:00:00Z');
  await repos.tenants.create({ id: 't2', companyName: 'T2', createdAt: now });
  const first = await issueEmailCode(repos, { userId: 'u2', tenantId: 't2', email: 'u2@example.invalid' }, now);
  const second = await issueEmailCode(repos, { userId: 'u2', tenantId: 't2', email: 'u2@example.invalid' }, now);
  const old = await verifyEmailCode(repos, 'u2', first.code, now);
  assert.equal(old.ok, false, 'issuing a new code invalidates the previous one');
  const fresh = await verifyEmailCode(repos, 'u2', second.code, now);
  assert.equal(fresh.ok, true);

  const third = await issueEmailCode(repos, { userId: 'u2', tenantId: 't2', email: 'u2@example.invalid' }, now);
  const late = await verifyEmailCode(repos, 'u2', third.code, new Date(now.getTime() + 10 * 60 * 1000 + 1000));
  assert.equal(late.outcome, 'expired');
});

test('with no delivering sender the email option is refused and not offered', async () => {
  const plain = await startTestApp({ adminMfaEnforced: true, authRateLimit: { maxAttempts: 500, windowMs: 60000 } });
  try {
    const account = await signup(plain.baseUrl, 'email-mfa-3@example.invalid');
    plain.foundation.config.adminUserIds.push(account.userId);
    const start = await fetch(`${plain.baseUrl}/api/auth/mfa/enroll/start`, { method: 'POST', headers: { cookie: account.cookie } });
    const started = await start.json();
    await fetch(`${plain.baseUrl}/api/auth/mfa/enroll/confirm`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', cookie: account.cookie },
      body: JSON.stringify({ code: totpCode(started.manualKey, Date.now()) }),
    });
    const login = await fetch(`${plain.baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'email-mfa-3@example.invalid', password: 'correct horse 9' }),
    });
    const body = await login.json();
    assert.equal(body.mfaRequired, true);
    assert.equal(body.emailCodeAvailable, false, 'the log sender delivers nothing, so the option is not offered');
    const pending = (login.headers.get('set-cookie') || '').split(';')[0];
    const refused = await fetch(`${plain.baseUrl}/api/auth/mfa/email/send`, { method: 'POST', headers: { cookie: pending } });
    assert.equal(refused.status, 409);
    assert.equal((await refused.json()).error, 'mfa_email_unavailable');
  } finally { await stopTestApp(plain); }
});

test('ADMIN_MFA_ENFORCED=false lets an enrolled admin sign in with the password alone', async () => {
  const off = await startTestApp({ adminMfaEnforced: false, authRateLimit: { maxAttempts: 500, windowMs: 60000 } });
  try {
    const account = await signup(off.baseUrl, 'escape-hatch@example.invalid');
    off.foundation.config.adminUserIds.push(account.userId);
    const start = await fetch(`${off.baseUrl}/api/auth/mfa/enroll/start`, { method: 'POST', headers: { cookie: account.cookie } });
    const started = await start.json();
    const confirm = await fetch(`${off.baseUrl}/api/auth/mfa/enroll/confirm`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', cookie: account.cookie },
      body: JSON.stringify({ code: totpCode(started.manualKey, Date.now()) }),
    });
    assert.equal(confirm.status, 200, 'the admin is genuinely enrolled');

    const login = await fetch(`${off.baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'escape-hatch@example.invalid', password: 'correct horse 9' }),
    });
    const body = await login.json();
    assert.equal(login.status, 200);
    assert.equal(body.mfaRequired, undefined, 'no pending second-factor step while enforcement is off');
    assert.equal(body.isAdmin, true);
    const session = (login.headers.get('set-cookie') || '').split(';')[0];
    const overview = await fetch(`${off.baseUrl}/api/admin/overview`, { headers: { cookie: session } });
    assert.equal(overview.status, 200, 'the operator can reach the admin surface again');
  } finally { await stopTestApp(off); }
});
