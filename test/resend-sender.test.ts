/**
 * Resend adapter tests - mocked fetch only, nothing leaves the process.
 * Covers: request shape, success mapping, provider-error mapping, network
 * failure, API-key secrecy in errors, and factory selection/fail-closed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ResendEmailSender } from '../src/lib/server/email/resend';
import { createEmailSender, LogEmailSender } from '../src/lib/server/email/sender';

const KEY = 're_test_key_123';
const FROM = 'TenderAgent <no-reply@example.co.za>';

type CapturedCall = { url: string; init: { method: string; headers: Record<string, string>; body: string } };

function mockFetch(status: number, payload: unknown, captured: CapturedCall[]) {
  return async (url: string, init: CapturedCall['init']) => {
    captured.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => payload };
  };
}

test('resend: delivers=true and sends the expected request shape', async () => {
  const captured: CapturedCall[] = [];
  const sender = new ResendEmailSender(KEY, FROM, mockFetch(200, { id: 'email_abc' }, captured));
  assert.equal(sender.delivers, true);

  const result = await sender.send({ to: 'user@example.com', subject: 'Hi', text: 'body text' });
  assert.deepEqual(result, { ok: true, id: 'email_abc' });

  assert.equal(captured.length, 1);
  const call = captured[0];
  assert.equal(call.url, 'https://api.resend.com/emails');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(call.init.headers['Content-Type'], 'application/json');
  const body = JSON.parse(call.init.body);
  assert.deepEqual(body, {
    from: FROM,
    to: ['user@example.com'],
    subject: 'Hi',
    text: 'body text',
  });
});

test('resend: provider rejection reports status only - echoed request data never leaks', async () => {
  // Provider validation messages can echo recipient, subject, body or token
  // fragments back; the adapter must surface status only.
  const echo = 'Invalid to address victim@example.com in reset link tok_secret123';
  const sender = new ResendEmailSender(KEY, FROM, mockFetch(422, { message: echo }, []));
  const result = await sender.send({ to: 'victim@example.com', subject: 's', text: 'tok_secret123' });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /HTTP 422/);
  assert.ok(!(result.error ?? '').includes(KEY), 'API key must never appear in errors');
  assert.ok(!(result.error ?? '').includes('victim@example.com'), 'recipient must never be echoed');
  assert.ok(!(result.error ?? '').includes('tok_secret123'), 'tokens must never be echoed');
  assert.ok(!(result.error ?? '').includes('Invalid to address'), 'provider text must not pass through');
});

test('resend: network failure maps to ok=false without key or body leakage', async () => {
  const sender = new ResendEmailSender(KEY, FROM, async () => {
    throw new Error(`boom using ${KEY}`);
  });
  const result = await sender.send({ to: 'u@e.com', subject: 's', text: 'secret body' });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /network/);
  assert.ok(!(result.error ?? '').includes(KEY));
  assert.ok(!(result.error ?? '').includes('secret body'));
});

test('resend: non-JSON error body still reports status', async () => {
  const sender = new ResendEmailSender(KEY, FROM, async () => ({
    ok: false,
    status: 500,
    json: async () => {
      throw new Error('not json');
    },
  }));
  const result = await sender.send({ to: 'u@e.com', subject: 's', text: 't' });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /HTTP 500/);
});

test('resend: constructor rejects empty key or from', () => {
  assert.throws(() => new ResendEmailSender('', FROM), /API key/);
  assert.throws(() => new ResendEmailSender(KEY, '  '), /from address/);
});

test('factory: default and log providers still select the log sender', () => {
  assert.ok(createEmailSender({}) instanceof LogEmailSender);
  assert.ok(createEmailSender({ provider: 'log' }) instanceof LogEmailSender);
});

test('factory: resend requires key and from, then selects the adapter', () => {
  assert.throws(() => createEmailSender({ provider: 'resend' }), /RESEND_API_KEY/);
  assert.throws(() => createEmailSender({ provider: 'resend', resendApiKey: KEY }), /EMAIL_FROM/);
  const sender = createEmailSender({ provider: 'resend', resendApiKey: KEY, emailFrom: FROM });
  assert.ok(sender instanceof ResendEmailSender);
  assert.equal(sender.delivers, true);
});

test('factory: unknown provider still fails closed', () => {
  assert.throws(() => createEmailSender({ provider: 'sendgrid' }), /not available/);
});
