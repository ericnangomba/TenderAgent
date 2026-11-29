import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { mountPasswordReset } from '../src/lib/server/email/mountPasswordReset';
import { createMemoryRepos } from '../src/lib/server/repos/memory';
import { hashPassword, verifyPassword } from '../src/lib/server/passwords';
import { testConfig } from './helpers';

const ORIGIN = 'https://tenderagent1.netlify.app';

async function listen(app: express.Express): Promise<{ server: Server; baseUrl: string }> {
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test('mount gate: disabled config leaves the endpoints unmounted (404)', async () => {
  const app = express();
  app.use(express.json());
  const mounted = await mountPasswordReset(app, testConfig({ passwordResetEnabled: false }), createMemoryRepos());
  assert.equal(mounted, false);
  const { server, baseUrl } = await listen(app);
  try {
    const res = await fetch(`${baseUrl}/api/auth/password-reset/request`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.co.za' }),
    });
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test('mount gate: enabled + memory store mounts a working flow through the real mount path', async () => {
  const repos = createMemoryRepos();
  await repos.tenants.create({ id: 't1', companyName: 'Mount Co', createdAt: new Date() });
  await repos.users.create({ id: 'u1', tenantId: 't1', email: 'mount@example.com', passwordHash: await hashPassword('mount-old-pass'), createdAt: new Date() });

  const app = express();
  app.use(express.json());
  const mounted = await mountPasswordReset(
    app,
    testConfig({ passwordResetEnabled: true, publicOrigin: ORIGIN, minPasswordLength: 10 }),
    repos,
  );
  assert.equal(mounted, true);
  const { server, baseUrl } = await listen(app);
  try {
    const req = await fetch(`${baseUrl}/api/auth/password-reset/request`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mount@example.com' }),
    });
    assert.equal(req.status, 200);

    // The mounted router used the log sender: recover the token from its outbox
    // by requesting again would hit the cooldown, so drive confirm via the
    // store path is not reachable here - assert the account is unchanged until
    // a token is consumed, and that a bogus token is rejected.
    const bad = await fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'a'.repeat(64), password: 'mount-new-pass' }),
    });
    assert.equal(bad.status, 400);
    const user = await repos.users.getByEmail('mount@example.com');
    assert.ok(await verifyPassword('mount-old-pass', user!.passwordHash));
  } finally {
    server.close();
  }
});

test('mount gate: enabled without PUBLIC_ORIGIN refuses loudly', async () => {
  const app = express();
  await assert.rejects(
    mountPasswordReset(app, testConfig({ passwordResetEnabled: true, publicOrigin: '' }), createMemoryRepos()),
    /PUBLIC_ORIGIN/,
  );
});

test('mount gate: enabled on the mongo store refuses loudly (no reset-token store for that driver)', async () => {
  const app = express();
  await assert.rejects(
    mountPasswordReset(app, testConfig({ passwordResetEnabled: true, publicOrigin: ORIGIN, store: 'mongo' }), createMemoryRepos()),
    /not supported with STORE=mongo/,
  );
});
