import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Pool } from 'pg';
import { createEmailSender, LogEmailSender } from '../src/lib/server/email/sender';
import {
  createPasswordResetRouter,
  InMemoryPasswordResetStore,
  buildPasswordResetLink,
  passwordResetAccounts,
} from '../src/lib/server/email/passwordReset';
import {
  ensurePasswordResetSchema,
  PostgresPasswordResetStore,
} from '../src/lib/server/email/postgresPasswordResetStore';
import { digestToken } from '../src/lib/server/email/verification';
import { createMemoryRepos } from '../src/lib/server/repos/memory';
import { ensurePostgresSchema, createPostgresRepos } from '../src/lib/server/repos/postgres';
import type { FoundationRepos } from '../src/lib/server/repos/types';
import { createSession, resolveSession } from '../src/lib/server/auth';
import { hashPassword, verifyPassword } from '../src/lib/server/passwords';

const ORIGIN = 'https://tenderagent1.netlify.app';
const TOKEN_RE = /https:\/\/tenderagent1\.netlify\.app\/reset-password\?token=([0-9a-f]{64})/;
const SESSION_CONFIG = { sessionTtlHours: 1 } as any;
const MIN_PW = 10;

interface Flow {
  baseUrl: string;
  server: Server;
  sender: LogEmailSender;
  store: InMemoryPasswordResetStore;
  repos: FoundationRepos;
  user: { id: string; tenantId: string; email: string; passwordHash: string; createdAt: Date };
}

async function startFlow(overrides: { resendCooldownMs?: number; perIpHourlyCap?: number } = {}): Promise<Flow> {
  const sender = createEmailSender({}) as LogEmailSender;
  const store = new InMemoryPasswordResetStore();
  const repos = createMemoryRepos();
  const tenant = { id: 't1', companyName: 'Reset Co', createdAt: new Date() };
  await repos.tenants.create(tenant);
  const user = {
    id: 'u1', tenantId: tenant.id, email: 'owner@example.com',
    passwordHash: await hashPassword('old-password-1'), createdAt: new Date(),
  };
  await repos.users.create(user);
  const app = express();
  app.use(express.json());
  app.use('/api/auth/password-reset', createPasswordResetRouter({
    sender, store, accounts: passwordResetAccounts(repos),
    publicOrigin: ORIGIN, tokenTtlMs: 60_000, minPasswordLength: MIN_PW, ...overrides,
  }));
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${port}`, server, sender, store, repos, user };
}

async function requestReset(baseUrl: string, email: string) {
  return fetch(`${baseUrl}/api/auth/password-reset/request`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
}

async function confirm(baseUrl: string, token: string, password: string) {
  return fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password }),
  });
}

test('request emails a one-time reset link; confirm sets the new password and revokes every session', async () => {
  const { baseUrl, server, sender, repos, user } = await startFlow();
  try {
    // Two live sessions (two devices) before the reset.
    const s1 = await createSession(repos, SESSION_CONFIG, user);
    const s2 = await createSession(repos, SESSION_CONFIG, user);
    assert.ok(await resolveSession(repos, s1.token));
    assert.ok(await resolveSession(repos, s2.token));

    const res = await requestReset(baseUrl, 'Owner@Example.com');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { success: true });
    assert.equal(sender.outbox.length, 1);
    assert.equal(sender.outbox[0].to, 'owner@example.com');
    const token = sender.outbox[0].text.match(TOKEN_RE)![1];
    assert.ok(token, 'email body must contain the reset link with a 64-hex token');

    const ok = await confirm(baseUrl, token, 'new-password-2');
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { success: true });

    // Password actually changed.
    const updated = await repos.users.getByEmail('owner@example.com');
    assert.ok(await verifyPassword('new-password-2', updated!.passwordHash));
    assert.ok(!(await verifyPassword('old-password-1', updated!.passwordHash)));

    // Both sessions revoked: forced re-login on every device.
    assert.equal(await resolveSession(repos, s1.token), null);
    assert.equal(await resolveSession(repos, s2.token), null);

    // One-time use: replay fails.
    assert.equal((await confirm(baseUrl, token, 'another-pass-3')).status, 400);
  } finally {
    server.close();
  }
});

test('unknown account: identical generic success, no email, no token stored', async () => {
  const { baseUrl, server, sender, store } = await startFlow();
  try {
    const res = await requestReset(baseUrl, 'ghost@example.com');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { success: true });
    assert.equal(sender.outbox.length, 0);
    assert.equal((store as any).records.size, 0);
  } finally {
    server.close();
  }
});

test('cooldown and cap behave identically for known and unknown addresses (no enumeration oracle)', async () => {
  const { baseUrl, server, sender } = await startFlow({ resendCooldownMs: 60_000, perIpHourlyCap: 10 });
  try {
    assert.equal((await requestReset(baseUrl, 'owner@example.com')).status, 200);
    const knownRetry = await requestReset(baseUrl, 'owner@example.com');
    assert.equal(knownRetry.status, 429);
    assert.deepEqual(await knownRetry.json(), { success: false, error: 'reset_email_recently_sent' });

    assert.equal((await requestReset(baseUrl, 'ghost@example.com')).status, 200);
    const unknownRetry = await requestReset(baseUrl, 'ghost@example.com');
    assert.equal(unknownRetry.status, 429);
    assert.deepEqual(await unknownRetry.json(), { success: false, error: 'reset_email_recently_sent' });

    // Only the known address ever produced an email.
    assert.equal(sender.outbox.length, 1);
    assert.equal(sender.outbox[0].to, 'owner@example.com');
  } finally {
    server.close();
  }
});

test('too-short new password is rejected WITHOUT burning the token', async () => {
  const { baseUrl, server, sender, repos } = await startFlow();
  try {
    await requestReset(baseUrl, 'owner@example.com');
    const token = sender.outbox[0].text.match(TOKEN_RE)![1];

    const short = await confirm(baseUrl, token, 'short');
    assert.equal(short.status, 400);
    assert.match((await short.json()).error, /at least 10 characters/);

    // Same link still works once the password is fixed.
    const ok = await confirm(baseUrl, token, 'long-enough-now');
    assert.equal(ok.status, 200);
    const updated = await repos.users.getByEmail('owner@example.com');
    assert.ok(await verifyPassword('long-enough-now', updated!.passwordHash));
  } finally {
    server.close();
  }
});

test('requesting a new link invalidates the previous token (resend)', async () => {
  const { baseUrl, server, sender } = await startFlow({ resendCooldownMs: 0 });
  try {
    await requestReset(baseUrl, 'owner@example.com');
    const first = sender.outbox[0].text.match(TOKEN_RE)![1];
    await requestReset(baseUrl, 'owner@example.com');
    const second = sender.outbox[1].text.match(TOKEN_RE)![1];
    assert.notEqual(first, second);
    assert.equal((await confirm(baseUrl, first, 'first-try-pass')).status, 400);
    assert.equal((await confirm(baseUrl, second, 'second-try-pass')).status, 200);
  } finally {
    server.close();
  }
});

test('only the token digest is stored, never the raw token', async () => {
  const { baseUrl, server, sender, store } = await startFlow();
  try {
    await requestReset(baseUrl, 'owner@example.com');
    const token = sender.outbox[0].text.match(TOKEN_RE)![1];
    const internal = (store as any).records as Map<string, { digest: string }>;
    assert.equal(internal.size, 1);
    const [key, record] = [...internal.entries()][0];
    assert.equal(key, digestToken(token));
    assert.equal(record.digest, digestToken(token));
    assert.ok(!JSON.stringify([...internal.entries()]).includes(token));
  } finally {
    server.close();
  }
});

test('log output never contains the raw token', async () => {
  const { baseUrl, server, sender } = await startFlow();
  const logged: string[] = [];
  const original = console.log;
  console.log = (...args: any[]) => { logged.push(args.join(' ')); };
  try {
    await requestReset(baseUrl, 'owner@example.com');
  } finally {
    console.log = original;
    server.close();
  }
  const token = sender.outbox[0].text.match(TOKEN_RE)![1];
  assert.ok(logged.length >= 1);
  assert.ok(logged.every((line) => !line.includes(token) && !line.includes(sender.outbox[0].text)));
});

test('unknown or malformed tokens are rejected; expired tokens are burned', async () => {
  const { baseUrl, server, sender, store } = await startFlow();
  try {
    assert.equal((await confirm(baseUrl, 'a'.repeat(64), 'whatever-pass-1')).status, 400);
    assert.equal((await confirm(baseUrl, 'not-a-token', 'whatever-pass-1')).status, 400);
    assert.equal(sender.outbox.length, 0);

    const expired = 'f'.repeat(64);
    await store.save({ digest: digestToken(expired), email: 'owner@example.com', expiresAt: new Date(Date.now() - 1000) });
    assert.equal((await confirm(baseUrl, expired, 'whatever-pass-1')).status, 400);
    // Burned: a second attempt is indistinguishable from unknown.
    assert.equal(await store.consume(digestToken(expired)), null);
  } finally {
    server.close();
  }
});

test('concurrent confirms of the same token: exactly one succeeds', async () => {
  const store = new InMemoryPasswordResetStore();
  const token = 'b'.repeat(64);
  await store.save({ digest: digestToken(token), email: 'race@example.com', expiresAt: new Date(Date.now() + 60_000) });
  const results = await Promise.all([
    store.consume(digestToken(token)),
    store.consume(digestToken(token)),
    store.consume(digestToken(token)),
  ]);
  assert.equal(results.filter((r) => r !== null).length, 1);
});

test('reset link strips trailing slashes from the origin', () => {
  assert.equal(
    buildPasswordResetLink('https://tenderagent1.netlify.app/', 'ab'.repeat(32)),
    `https://tenderagent1.netlify.app/reset-password?token=${'ab'.repeat(32)}`,
  );
});

// --- Postgres store and repo primitives: run only when the isolated local test DB is available. ---

const pgUri = process.env.ISOLATED_BETA_PG_URL;

test('postgres store: digest-only save, single-use, resend invalidation, concurrent consume', { skip: !pgUri }, async () => {
  const pool = new Pool({ connectionString: pgUri, max: 6 });
  try {
    await ensurePasswordResetSchema(pool);
    await pool.query('TRUNCATE foundation_password_resets');
    const store = new PostgresPasswordResetStore(pool);

    const token = 'c'.repeat(64);
    await store.save({ digest: digestToken(token), email: 'pg@example.com', expiresAt: new Date(Date.now() + 60_000) });

    // Digest-only: the raw token appears nowhere in the table.
    const { rows } = await pool.query('SELECT digest, email FROM foundation_password_resets');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].digest, digestToken(token));
    assert.ok(!JSON.stringify(rows).includes(token));

    // Concurrent consume: exactly one winner.
    const race = await Promise.all([
      store.consume(digestToken(token)),
      store.consume(digestToken(token)),
      store.consume(digestToken(token)),
    ]);
    assert.equal(race.filter((r) => r !== null).length, 1);

    // Resend invalidates the earlier token.
    const t1 = 'd'.repeat(64), t2 = 'e'.repeat(64);
    await store.save({ digest: digestToken(t1), email: 'pg2@example.com', expiresAt: new Date(Date.now() + 60_000) });
    await store.save({ digest: digestToken(t2), email: 'pg2@example.com', expiresAt: new Date(Date.now() + 60_000) });
    assert.equal(await store.consume(digestToken(t1)), null);
    assert.ok((await store.consume(digestToken(t2)))?.email === 'pg2@example.com');
  } finally {
    await pool.end();
  }
});

test('postgres repos: updatePasswordHash flips the stored hash; deleteForUser revokes only that user', { skip: !pgUri }, async () => {
  const pool = new Pool({ connectionString: pgUri!, max: 6 });
  try {
    await ensurePostgresSchema(pool);
    await pool.query('DELETE FROM foundation_sessions');
    await pool.query('DELETE FROM foundation_users');
    await pool.query('DELETE FROM foundation_tenants');
    const repos = createPostgresRepos(pool);

    await repos.tenants.create({ id: 't1', companyName: 'PG Co', createdAt: new Date() });
    await repos.tenants.create({ id: 't2', companyName: 'Other Co', createdAt: new Date() });
    await repos.users.create({ id: 'u1', tenantId: 't1', email: 'pg-owner@example.com', passwordHash: await hashPassword('pg-old-pass-1'), createdAt: new Date() });
    await repos.users.create({ id: 'u2', tenantId: 't2', email: 'pg-other@example.com', passwordHash: await hashPassword('pg-old-pass-2'), createdAt: new Date() });

    const newHash = await hashPassword('pg-new-pass-1');
    assert.equal(await repos.users.updatePasswordHash('u1', newHash), true);
    assert.equal(await repos.users.updatePasswordHash('no-such-user', newHash), false);
    const updated = await repos.users.getByEmail('pg-owner@example.com');
    assert.ok(await verifyPassword('pg-new-pass-1', updated!.passwordHash));
    assert.ok(!(await verifyPassword('pg-old-pass-1', updated!.passwordHash)));

    const mkSession = (id: string, userId: string, tenantId: string) => ({
      id, userId, tenantId, tokenHash: `hash-${id}`, expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(),
    });
    await repos.sessions.create(mkSession('s1', 'u1', 't1'));
    await repos.sessions.create(mkSession('s2', 'u1', 't1'));
    await repos.sessions.create(mkSession('s3', 'u2', 't2'));
    assert.equal(await repos.sessions.deleteForUser('u1'), 2);
    assert.equal(await repos.sessions.getByTokenHash('hash-s1'), null);
    assert.equal(await repos.sessions.getByTokenHash('hash-s2'), null);
    assert.ok(await repos.sessions.getByTokenHash('hash-s3'), 'other user sessions untouched');
  } finally {
    await pool.end();
  }
});
