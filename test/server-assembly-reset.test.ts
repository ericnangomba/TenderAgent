import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Regression check THROUGH THE REAL SERVER ASSEMBLY (server.ts as a
 * subprocess), not a hand-wired app. The isolated mount test mounts the
 * reset router onto a bare express app that already has express.json(), so
 * it could not see that server.ts mounted the router BEFORE body parsing -
 * in the real assembly every reset POST arrived without a parsed body and
 * the journey 400'd. This test boots server.ts exactly as deployed and
 * drives the endpoints over HTTP.
 *
 * Runs the memory store in NODE_ENV=development (vite middleware boots; no
 * database needed). The log-sender escape is set explicitly, as fixtures do.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function freePort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address() as net.AddressInfo;
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  return port;
}

async function waitForHealth(baseUrl: string, child: ChildProcess, timeoutMs = 90000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let childExited = false;
  child.on('exit', () => { childExited = true; });
  while (Date.now() < deadline) {
    if (childExited) throw new Error('server.ts exited before becoming healthy');
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new Error('server.ts did not become healthy in time');
}

test('real server assembly: reset POSTs receive parsed bodies (mount-order regression)', { timeout: 150000 }, async (t) => {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      STORE: 'memory',
      PORT: String(port),
      PUBLIC_ORIGIN: baseUrl,
      PASSWORD_RESET_ENABLED: 'true',
      PASSWORD_RESET_ALLOW_LOG_SENDER: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  child.stdout!.on('data', (d) => { serverLog += d; });
  child.stderr!.on('data', (d) => { serverLog += d; });

  try {
    await waitForHealth(baseUrl, child);

    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    assert.equal(health.passwordReset, 'on', 'health must advertise the mounted journey');

    // The regression: before the mount-order fix this returned 400 (missing
    // email) because the router saw no parsed body. Now the generic,
    // enumeration-safe 200 must come back.
    const request = await fetch(`${baseUrl}/api/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'assembly-check@example.com' }),
    });
    assert.equal(request.status, 200, `request endpoint must parse its JSON body (got ${request.status})`);

    // Confirm with a bogus token must reach the router too: a parsed body
    // yields the token-specific 400, not a body-parse 400.
    const confirm = await fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'ef'.repeat(32), password: 'assembly-check-pass-1' }),
    });
    assert.equal(confirm.status, 400);
    const confirmBody = await confirm.json();
    assert.match(String(confirmBody.error ?? ''), /invalid|expired/i, 'confirm must reject the token, not the body shape');
  } finally {
    child.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const t2 = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000);
      child.on('exit', () => { clearTimeout(t2); resolve(); });
    });
    if (child.exitCode !== null && child.exitCode !== 0 && !serverLog.includes('Listening')) {
      console.error('server.ts log tail:', serverLog.slice(-2000));
    }
  }
});
