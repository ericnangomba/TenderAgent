import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, stopTestApp, signup, type TestApp } from './helpers';
import { registerParseJobRoutes } from '../src/lib/server/parseJobs';

let t: TestApp;
let release: () => void = () => {};
let calls = 0;
// A fake reader: reports progress, waits to be released, then returns OCR text.
const read: any = async (_buf: Buffer, opts: any) => {
  calls++;
  opts.ocr.onProgress(0, 3); opts.ocr.onProgress(1, 3);
  await new Promise<void>(r => { release = r; });
  opts.ocr.onProgress(3, 3);
  return { ok: true, kind: 'pdf-ocr', text: 'TENDER NO: X1 scanned text', pageCount: 3, ocr: { pagesRead: 3, totalPages: 3, stoppedEarly: false } };
};
let jobs: Map<string, any>;
before(async () => { t = await startTestApp(); jobs = registerParseJobRoutes(t.app, { read }).jobs; });
after(async () => { await stopTestApp(t); });

const api = (path: string, cookie: string, method = 'GET', body?: any) =>
  fetch(`${t.baseUrl}${path}`, { method, headers: { 'Content-Type': 'application/json', cookie, origin: t.baseUrl }, body: body ? JSON.stringify(body) : undefined });
const poll = async (id: string, cookie: string) => (await api(`/api/parse-jobs/${id}`, cookie)).json() as Promise<any>;

test('upload returns at once, shows progress, then the result once, then it is gone', async () => {
  const u = await signup(t.baseUrl, 'job1@test.example');
  const started = await api('/api/parse-jobs', u.cookie, 'POST', { base64Data: Buffer.from('%PDF-1.4 fake').toString('base64') });
  assert.equal(started.status, 202);
  const { jobId } = await started.json() as any;
  await new Promise(r => setTimeout(r, 50));
  const mid = await poll(jobId, u.cookie);
  assert.equal(mid.status, 'running');
  assert.equal(mid.progress.pagesRead, 1);
  assert.equal(mid.progress.totalPages, 3);
  release(); await new Promise(r => setTimeout(r, 50));
  const done = await poll(jobId, u.cookie);
  assert.equal(done.status, 'done');
  assert.match(done.result.text, /scanned text/);
  assert.equal(done.result.ocr.pagesRead, 3);
  assert.equal((await api(`/api/parse-jobs/${jobId}`, u.cookie)).status, 404, 'deleted after delivery');
});

test('a job belongs to its owner: others and signed-out callers get nothing', async () => {
  const a = await signup(t.baseUrl, 'job2a@test.example');
  const b = await signup(t.baseUrl, 'job2b@test.example');
  const { jobId } = await (await api('/api/parse-jobs', a.cookie, 'POST', { base64Data: 'AAAA' })).json() as any;
  assert.equal((await api(`/api/parse-jobs/${jobId}`, b.cookie)).status, 404);
  assert.equal((await fetch(`${t.baseUrl}/api/parse-jobs/${jobId}`)).status, 401);
  assert.equal((await fetch(`${t.baseUrl}/api/parse-jobs`, { method: 'POST', headers: { 'Content-Type': 'application/json', origin: t.baseUrl }, body: '{}' })).status, 401);
  // second upload while the first is still running is refused
  assert.equal((await api('/api/parse-jobs', a.cookie, 'POST', { base64Data: 'AAAA' })).status, 429);
  release(); await new Promise(r => setTimeout(r, 50));
  assert.equal((await poll(jobId, a.cookie)).status, 'done');
});

test('empty body is rejected; a failed read reports a plain reason', async () => {
  const u = await signup(t.baseUrl, 'job3@test.example');
  assert.equal((await api('/api/parse-jobs', u.cookie, 'POST', {})).status, 400);
  const t2 = await startTestApp();
  try {
    registerParseJobRoutes(t2.app, { read: (async () => ({ ok: false, failure: 'no_text' })) as any });
    const v = await signup(t2.baseUrl, 'job4@test.example');
    const h = { 'Content-Type': 'application/json', cookie: v.cookie, origin: t2.baseUrl };
    const { jobId } = await (await fetch(`${t2.baseUrl}/api/parse-jobs`, { method: 'POST', headers: h, body: JSON.stringify({ base64Data: 'AAAA' }) })).json() as any;
    await new Promise(r => setTimeout(r, 50));
    const r = await (await fetch(`${t2.baseUrl}/api/parse-jobs/${jobId}`, { headers: h })).json() as any;
    assert.equal(r.status, 'failed');
    assert.match(r.error, /No readable text/);
  } finally { await stopTestApp(t2); }
});

test('server.ts actually mounts the job routes', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync('server.ts', 'utf8');
  assert.match(src, /registerParseJobRoutes\(app\)/);
});
