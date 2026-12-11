/**
 * First run and a dead upstream. A brand-new account must never be told it has
 * no subscription while the account request is still in flight, and a Treasury
 * that is not answering must be reported as both sources failing. No network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessGuidance, toolsAvailable } from '../src/lib/access/workspaceAccess';
import { refreshOcdsFeed, createFeedStatus } from '../src/lib/server/ocdsSync';

const NOW = new Date('2026-12-11T10:00:00Z');

test('an account that has not loaded yet is pending, never unsubscribed', () => {
  const g = accessGuidance(null);
  assert.equal(g.tone, 'pending');
  assert.equal(g.title, 'Checking your access');
  assert.doesNotMatch(`${g.title} ${g.body}`, /no active subscription/i);
  assert.equal(toolsAvailable(null), false, 'tools stay locked while the account is pending');
});

test('a failed access check is a retry, not a subscription verdict', () => {
  const g = accessGuidance(null, true);
  assert.equal(g.tone, 'blocked');
  assert.match(g.body, /retry the access check/i);
  assert.doesNotMatch(g.body, /no active subscription/i);
});

test('a free account is usable, and says so', () => {
  const g = accessGuidance({ freemium: { includedAnalyses: 3, resetsAt: '2027-01-01T00:00:00Z' }, usage: { analyses: 0, serpapiLookups: 0 } });
  assert.equal(g.tone, 'ok');
  assert.match(g.body, /3 of 3 free analyses/);
});

test('both feed sources failing are named in one message', async () => {
  const store = new Map<string, any>();
  const status = createFeedStatus();
  const dead = (async () => { throw new Error('The operation was aborted due to timeout'); }) as any;
  await refreshOcdsFeed(store, status, { fetchImpl: dead, now: NOW, retryDelayMs: 0, attemptTimeoutMs: 1 });
  assert.match(status.lastError || '', /portal/);
  assert.match(status.lastError || '', /open-data API/);
  assert.equal(status.lastSyncedAt, null, 'no success time is invented');
});

test('an explicit OCDS-only pull keeps the raw upstream message', async () => {
  const status = createFeedStatus();
  const failing = (async () => ({ ok: false, status: 503, json: async () => ({}) })) as any;
  await refreshOcdsFeed(new Map(), status, { fetchImpl: failing, now: NOW, retryDelayMs: 0, source: 'ocds' });
  assert.match(status.lastError || '', /503/);
});

test('a host that does not answer fails the page at once instead of retrying it', async () => {
  const status = createFeedStatus();
  let calls = 0;
  const dead = (async () => { calls += 1; throw new Error('timeout'); }) as any;
  const started = Date.now();
  await refreshOcdsFeed(new Map(), status, { fetchImpl: dead, now: NOW, retryDelayMs: 0, attemptTimeoutMs: 1 });
  // Portal gives up after 2 pages and the open-data API after 3. Retrying a
  // dead host three times per page would be 15 attempts for the same answer.
  assert.ok(calls <= 5, `expected at most 5 attempts, saw ${calls}`);
  assert.ok(Date.now() - started < 5000);
});
