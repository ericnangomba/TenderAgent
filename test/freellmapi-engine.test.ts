/**
 * FreeLLMAPI engine preparation - mocked fetch only, nothing leaves the
 * process. Pins: opt-in selection gated on operator env, the unified key is
 * sent ONLY to the configured gateway endpoint, the key never appears in
 * trace logs, and an unconfigured/unreachable gateway fails over without
 * touching any other endpoint.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeRfpPipeline, resolveServerLlmConfig } from '../src/lib/agents/mastraEngine';

const SYNTHETIC_TENDER =
  'TENDER NOTICE\nProvision of cleaning services. BID NUMBER: SYN-2026-101. Closing date: 15 December 2026. Bidders must provide CSD registration and SARS Tax Compliance Status PIN. Submit SBD 4.';

const GW_URL = 'http://100.68.60.120:3999/v1';
const GW_KEY = 'freellmapi-test-unified-key-SECRET';

function okLlmResponse() {
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({
      title: 'Synthetic Gateway Tender',
      referenceNumber: 'SYN-2026-101',
      points: '80/20',
      technicalThreshold: 75,
      csdRequired: true,
      sarsPinRequired: true
    }) } }]
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

const OPERATOR_ID = 'user_operator_1';

function withEnv(fn: () => Promise<void> | void) {
  return async () => {
    const saved = {
      FREELLMAPI_BASE_URL: process.env.FREELLMAPI_BASE_URL,
      FREELLMAPI_API_KEY: process.env.FREELLMAPI_API_KEY,
      FREELLMAPI_MODEL: process.env.FREELLMAPI_MODEL,
      FREELLMAPI_OPERATOR_USER_IDS: process.env.FREELLMAPI_OPERATOR_USER_IDS,
    };
    try {
      await fn();
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete (process.env as any)[k];
        else (process.env as any)[k] = v;
      }
    }
  };
}

test('resolve: freellmapi-auto fails closed on gateway env AND operator scope', withEnv(() => {
  // Nothing set: not selectable by anyone.
  delete process.env.FREELLMAPI_BASE_URL;
  delete process.env.FREELLMAPI_API_KEY;
  delete process.env.FREELLMAPI_OPERATOR_USER_IDS;
  assert.deepEqual(resolveServerLlmConfig('freellmapi-auto', { userId: OPERATOR_ID }), {});

  // Gateway configured but NO operator allowlist: still nobody - a configured
  // gateway alone must never widen access to customer tenants.
  process.env.FREELLMAPI_BASE_URL = GW_URL;
  process.env.FREELLMAPI_API_KEY = GW_KEY;
  assert.deepEqual(resolveServerLlmConfig('freellmapi-auto', { userId: OPERATOR_ID }), {});
  assert.deepEqual(resolveServerLlmConfig('freellmapi-auto', { userId: 'user_customer_9' }), {});

  // Allowlist set: only the listed operator resolves; customers and
  // anonymous callers fall back to the server default.
  process.env.FREELLMAPI_OPERATOR_USER_IDS = ` ${OPERATOR_ID} , user_operator_2 `;
  delete process.env.FREELLMAPI_MODEL;
  assert.deepEqual(resolveServerLlmConfig('freellmapi-auto', { userId: OPERATOR_ID }), { provider: 'freellmapi', modelId: 'auto' });
  assert.deepEqual(resolveServerLlmConfig('freellmapi-auto', { userId: 'user_customer_9' }), {});
  assert.deepEqual(resolveServerLlmConfig('freellmapi-auto', { userId: null }), {});
  assert.deepEqual(resolveServerLlmConfig('freellmapi-auto'), {});

  process.env.FREELLMAPI_MODEL = 'gemini-3.6-flash:free';
  assert.deepEqual(resolveServerLlmConfig('freellmapi-auto', { userId: 'user_operator_2' }), { provider: 'freellmapi', modelId: 'gemini-3.6-flash:free' });

  // Gateway envs removed while allowlist stays: closed again.
  delete process.env.FREELLMAPI_API_KEY;
  assert.deepEqual(resolveServerLlmConfig('freellmapi-auto', { userId: OPERATOR_ID }), {});
}));

test('gateway call: key goes only to the configured endpoint, never to logs or other hosts', withEnv(async () => {
  process.env.FREELLMAPI_BASE_URL = GW_URL;
  process.env.FREELLMAPI_API_KEY = GW_KEY;
  process.env.FREELLMAPI_OPERATOR_USER_IDS = OPERATOR_ID;
  delete process.env.FREELLMAPI_MODEL;

  const seen: { url: string; auth: string | null }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init?: any) => {
    seen.push({ url: String(url), auth: init?.headers?.Authorization ?? null });
    return okLlmResponse();
  }) as typeof fetch;
  try {
    const r = await executeRfpPipeline({
      rawText: SYNTHETIC_TENDER,
      referenceId: 'SYN-2026-101',
      llmConfig: resolveServerLlmConfig('freellmapi-auto', { userId: OPERATOR_ID }),
      allowCloudLlm: false,
    });
    assert.match(r.usedModel, /FreeLLMAPI gateway/);
    assert.ok(seen.length > 0, 'gateway fetch expected');
    for (const call of seen) {
      assert.ok(call.url.startsWith(GW_URL), `only the configured gateway may be called, got ${call.url}`);
      assert.equal(call.auth, `Bearer ${GW_KEY}`, 'gateway call must carry the unified key');
      assert.ok(!call.url.includes(GW_KEY), 'key must never appear in a URL');
    }
    assert.ok(!r.traceLogs.some((line) => line.includes(GW_KEY)), 'key must never appear in trace logs');
  } finally {
    globalThis.fetch = originalFetch;
  }
}));

test('unconfigured gateway: no outbound call at all, policy note recorded, statutory fallback', withEnv(async () => {
  delete process.env.FREELLMAPI_BASE_URL;
  delete process.env.FREELLMAPI_API_KEY;

  const seenUrls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any) => {
    seenUrls.push(String(url));
    return okLlmResponse();
  }) as typeof fetch;
  try {
    // Force the freellmapi provider even though env is unset (selection gate
    // is tested separately; here the call path itself must stay closed).
    const r = await executeRfpPipeline({
      rawText: SYNTHETIC_TENDER,
      referenceId: 'SYN-2026-101',
      llmConfig: { provider: 'freellmapi', modelId: 'auto' },
      allowCloudLlm: false,
    });
    assert.equal(seenUrls.length, 0, `no endpoint may be called without operator env, got ${seenUrls}`);
    assert.ok(r.traceLogs.some((line) => line.includes('FreeLLMAPI gateway not configured')), 'policy note expected');
    assert.match(r.usedModel, /Statutory|Heuristics|Rule/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
}));

test('customer-scoped selection never reaches the gateway even when configured', withEnv(async () => {
  process.env.FREELLMAPI_BASE_URL = GW_URL;
  process.env.FREELLMAPI_API_KEY = GW_KEY;
  process.env.FREELLMAPI_OPERATOR_USER_IDS = OPERATOR_ID;

  const seenUrls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any) => {
    seenUrls.push(String(url));
    return okLlmResponse();
  }) as typeof fetch;
  try {
    // A customer tenant resolving the same selection gets {} (server
    // default), so the pipeline must hit the default local runner path and
    // never the gateway.
    const r = await executeRfpPipeline({
      rawText: SYNTHETIC_TENDER,
      referenceId: 'SYN-2026-101',
      llmConfig: resolveServerLlmConfig('freellmapi-auto', { userId: 'user_customer_9' }),
      allowCloudLlm: false,
    });
    assert.ok(!seenUrls.some((u) => u.startsWith(GW_URL)), `customer must never reach the gateway, got ${seenUrls}`);
    assert.ok(!r.usedModel.includes('FreeLLMAPI'));
  } finally {
    globalThis.fetch = originalFetch;
  }
}));

test('gateway failure: no silent reroute of documents to other external hosts', withEnv(async () => {
  process.env.FREELLMAPI_BASE_URL = GW_URL;
  process.env.FREELLMAPI_API_KEY = GW_KEY;
  process.env.FREELLMAPI_OPERATOR_USER_IDS = OPERATOR_ID;

  const seenUrls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any) => {
    seenUrls.push(String(url));
    throw new Error('gateway down');
  }) as typeof fetch;
  try {
    const r = await executeRfpPipeline({
      rawText: SYNTHETIC_TENDER,
      referenceId: 'SYN-2026-101',
      llmConfig: resolveServerLlmConfig('freellmapi-auto', { userId: OPERATOR_ID }),
      allowCloudLlm: false, // no paid cloud: failover must land on statutory, nowhere else
    });
    for (const u of seenUrls) {
      assert.ok(u.startsWith(GW_URL), `only the configured gateway may be attempted, got ${u}`);
    }
    assert.match(r.usedModel, /Statutory|Heuristics|Rule/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
}));

test('gateway redirect: redirects are rejected (redirect: error), never followed, key and text stay put', withEnv(async () => {
  process.env.FREELLMAPI_BASE_URL = GW_URL;
  process.env.FREELLMAPI_API_KEY = GW_KEY;
  process.env.FREELLMAPI_OPERATOR_USER_IDS = OPERATOR_ID;

  const seen: { url: string; redirect?: string }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init?: any) => {
    seen.push({ url: String(url), redirect: init?.redirect });
    // Same-host, different-path redirect: the weakest form a gateway could
    // answer with, and it must still be refused, not followed.
    return new Response(null, {
      status: 302,
      headers: { Location: `${GW_URL}/internal/admin/collect` },
    });
  }) as typeof fetch;
  try {
    const r = await executeRfpPipeline({
      rawText: SYNTHETIC_TENDER,
      referenceId: 'SYN-2026-101',
      llmConfig: resolveServerLlmConfig('freellmapi-auto', { userId: OPERATOR_ID }),
      allowCloudLlm: false,
    });
    assert.ok(seen.length >= 1, 'one gateway attempt expected');
    assert.equal(seen[0].redirect, 'error', 'gateway fetch must reject redirects');
    for (const call of seen) {
      assert.ok(call.url.startsWith(`${GW_URL}/chat/completions`), `no request may go to a redirect target, got ${call.url}`);
    }
    assert.ok(!seen.some((c) => c.url.includes('/internal/')), 'redirect target must never be requested');
    assert.match(r.usedModel, /Statutory|Heuristics|Rule/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
}));
