/** Shared test scaffolding: a minimal express app wired exactly like server.ts. */
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createFoundation, type Foundation } from '../src/lib/server/foundation';
import { loadConfig, type FoundationConfig } from '../src/lib/server/config';
import { createMemoryRepos } from '../src/lib/server/repos/memory';
import { MockBillingProvider } from '../src/lib/server/billing';
import { registerTenderFeedRoutes } from '../src/lib/server/tenderFeed';
import { registerMorningEmailRoutes, stripClientMorningEmail } from '../src/lib/server/morningEmail';
import { LogEmailSender, type EmailSender } from '../src/lib/server/email/sender';
import { SAMPLE_TENDERS } from './fixtures/sampleTenders';
import { encryptProfileFields, decryptProfileFields, profileForClient, prepareProfileSave } from '../src/lib/server/fieldCrypto';

export const TEST_SECRET = 'test-webhook-secret';

export function testConfig(overrides: Partial<FoundationConfig> = {}): FoundationConfig {
  return { ...loadConfig({}), authRequired: true, accountDeletionEnabled: true, adminMfaEnforced: false, mockBillingSecret: TEST_SECRET, profileFieldKey: '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff', ...overrides };
}

export interface TestApp {
  app: express.Express;
  foundation: Foundation;
  server: Server;
  baseUrl: string;
  tenderStore: Map<string, any>;
  mailSender: LogEmailSender;
  morningDeps: any;
}

export async function startTestApp(configOverrides: Partial<FoundationConfig> = {}, eraseEphemeral?: (tenantId: string) => void, requestLeaseMs?: number, fetchImpl?: typeof fetch, providers?: import('../src/lib/server/billing').BillingProvider[], emailSender?: EmailSender): Promise<TestApp> {
  const config = testConfig(configOverrides);
  const repos = createMemoryRepos();
  const foundation = createFoundation({ config, repos, providers: providers ?? [new MockBillingProvider(TEST_SECRET)], eraseEphemeral, requestLeaseMs, fetchImpl, emailSender });

  const app = express();
  // Same mount order as server.ts: reconciliation gate first, health exempt.
  app.use((req, res, next) => {
    if (req.path === '/api/health') { next(); return; }
    foundation.restoreReconciliationMiddleware(req, res, next);
  });
  app.get('/api/health', (_req, res) => res.json({ success: true, restoreReconciliation: foundation.config.restoreReconciliationRequired ? 'required' : 'off' }));
  app.use('/api/billing/webhook', foundation.webhookRouter);
  app.use(express.json());
  app.use(foundation.originCheckMiddleware);
app.use('/api', foundation.apiCacheHeaders);
  app.use(foundation.sessionMiddleware);
  app.use(foundation.tenantWorkMiddleware);
  app.use(foundation.guardMiddleware);
  app.use('/api', foundation.router);
  app.use('/api/admin', foundation.adminRouter);

  // Stub the LLM route (never call paid models in tests); use the REAL scrape
  // handler 
  app.post('/api/analyze', (_req, res) => res.json({ success: true, stub: 'analyze' }));
  app.post('/api/parse-document', (_req, res) => res.json({ success: true, stub: 'parse' }));

  // /api/profile exactly as server.ts serves it: requireAuth, per-tenant read,
  // field encryption on write, self-serve delete.
  app.get('/api/profile', foundation.requireAuth, async (req, res) => {
    const stored = await foundation.repos.profiles.get((req as any).auth.tenantId);
    const profile = stored ? profileForClient(foundation.config.profileFieldKey, stored.profile) : {};
    res.json({ success: true, profile });
  });
  app.post('/api/profile', foundation.requireAuth, async (req, res) => {
    try {
    const existing = await foundation.repos.profiles.get((req as any).auth.tenantId);
    const key = foundation.config.profileFieldKey;
    const saved = prepareProfileSave(key, existing?.profile || {}, stripClientMorningEmail(req.body || {}));
    await foundation.repos.profiles.put({ tenantId: (req as any).auth.tenantId, profile: saved, updatedAt: new Date() });
    res.json({ success: true, profile: profileForClient(key, saved) });
    } catch (error: any) { res.status(400).json({ success: false, error: error.message }); }
  });
  app.delete('/api/profile', foundation.requireAuth, async (req, res) => {
    await foundation.repos.profiles.delete((req as any).auth.tenantId);
    res.json({ success: true });
  });

  // Real tender-feed routes on a per-app store seeded exactly like server.ts.
  const tenderStore = new Map<string, any>();
  SAMPLE_TENDERS.forEach((t: any) => tenderStore.set(t.referenceNumber, t));
  const feedStatus = { source: 'test', lastAttemptAt: null, lastSyncedAt: new Date().toISOString(), lastError: null, warning: null, openCount: 0 };
  registerTenderFeedRoutes(app, { foundation, store: tenderStore, status: feedStatus as any, archive: foundation.repos.tenderArchive });
  const mailSender = new LogEmailSender();
  const morningDeps = { foundation, store: tenderStore, status: feedStatus, sender: mailSender, appUrl: 'https://app.test', deliveryEnabled: true, archive: foundation.repos.tenderArchive };
  registerMorningEmailRoutes(app, morningDeps);

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return { app, foundation, server, baseUrl: `http://127.0.0.1:${port}`, tenderStore, mailSender, morningDeps };
}

export function stopTestApp(t: TestApp): Promise<void> {
  return new Promise((resolve) => t.server.close(() => resolve()));
}

/** Signs up a fresh tenant and returns its session cookie + tenantId. */
export async function signup(baseUrl: string, email: string, password = 'correct horse 9'): Promise<{ cookie: string; tenantId: string; userId: string }> {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, companyName: 'Test Co' }),
  });
  if (!res.ok) throw new Error(`signup failed: ${res.status} ${await res.text()}`);
  const setCookie = res.headers.get('set-cookie') || '';
  const cookie = setCookie.split(';')[0];
  const body = await res.json();
  return { cookie, tenantId: body.tenantId, userId: body.userId };
}

export function signWebhook(payload: object): { body: string; signature: string } {
  const body = JSON.stringify(payload);
  return { body, signature: MockBillingProvider.sign(TEST_SECRET, body) };
}
