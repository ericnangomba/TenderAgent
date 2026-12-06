/** Word (.docx) and scanned-PDF (OCR) reading, on real public tender files. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readDocumentText } from '../src/lib/server/documentText';
import { readPortalDocument } from '../src/lib/server/portalDocument';

const fx = (n: string) => fs.readFileSync(path.join(process.cwd(), 'test', 'fixtures', 'docs', n));
const URL_OK = 'https://www.etenders.gov.za/Home/Download?blobName=x.docx&downloadedFileName=x';
const reply = (buf: Buffer) => (async () => new Response(new Uint8Array(buf), { status: 200 })) as unknown as typeof fetch;

test('reads a real .docx tender (Kwadukuza MN 102/2026)', async () => {
  const r = await readDocumentText(fx('kwadukuza-mn102.docx'));
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'docx');
  assert.match(r.text!, /ELECTRONIC PAYMENT PROCESSING/i);
  assert.equal(r.ocr, undefined);
});

test('reads a real scanned PDF by OCR and flags it', { timeout: 60_000 }, async () => {
  const r = await readDocumentText(fx('capetown-137g-p1.pdf'));
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'pdf-ocr');
  assert.match(r.text!, /137G\/2026\/27/);
  assert.match(r.text!, /INSULATED HAND TOOLS/);
  assert.equal(r.ocr!.pagesRead, 1);
  assert.equal(r.ocr!.stoppedEarly, false);
});

test('scanned PDF with OCR switched off fails honestly', async () => {
  const r = await readDocumentText(fx('capetown-137g-p1.pdf'), { allowOcr: false });
  assert.equal(r.ok, false);
  assert.equal(r.failure, 'no_text');
});

test('unsupported and corrupt files give a clear failure', async () => {
  const jpg = await readDocumentText(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]));
  assert.equal(jpg.ok, false);
  assert.equal(jpg.failure, 'unsupported');
  const bad = await readDocumentText(Buffer.from('PK\x03\x04 not really a zip'));
  assert.equal(bad.ok, false);
  const old = await readDocumentText(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]));
  assert.equal(old.ok, false);
  assert.match(old.detail || '', /\.doc|Word|older/i);
});

test('portal reader returns docx text and carries the OCR info for scans', { timeout: 60_000 }, async () => {
  const d = await readPortalDocument({ title: 'MN 102', url: URL_OK }, { fetchImpl: reply(fx('kwadukuza-mn102.docx')) });
  assert.equal(d.ok, true);
  assert.equal(d.kind, 'docx');
  const s = await readPortalDocument({ title: '137G', url: URL_OK }, { fetchImpl: reply(fx('capetown-137g-p1.pdf')) });
  assert.equal(s.ok, true);
  assert.equal(s.kind, 'pdf-ocr');
  assert.equal(s.ocr?.pagesRead, 1);
});

test('portal reader refuses a picture with a plain reason', async () => {
  const r = await readPortalDocument({ title: 'p', url: URL_OK }, { fetchImpl: reply(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])) });
  assert.equal(r.ok, false);
  assert.equal(r.failure, 'not_pdf');
});

import { readDocumentText as readDocText } from '../src/lib/server/documentText';
test('own bid skeleton .doc is rejected with a clear reason', async () => {
  const buf = Buffer.from("<!DOCTYPE html><html xmlns:w='urn:schemas-microsoft-com:office:word'><body><h1>Draft Bid Response Framework</h1><p><strong>Not ready for submission.</strong> Use the original tender.</p></body></html>");
  const r = await readDocText(buf);
  assert.equal(r.ok, false);
  assert.equal(r.failure, 'own_skeleton');
});
test('HTML-based .doc tender is read as text; OLE .doc flagged as old format', async () => {
  const r = await readDocText(Buffer.from('<html><body><h1>Tender 123</h1><p>Returnables: SBD 1, SBD 4 &amp; tax clearance PIN must be submitted.</p></body></html>'));
  assert.equal(r.ok, true);
  assert.match(r.text || '', /SBD 4 & tax clearance/);
  const ole = Buffer.from([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1,0,0,0,0]);
  assert.equal((await readDocText(ole)).failure, 'old_doc');
});
