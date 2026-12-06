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

import { analyseTenderPack } from '../src/lib/utils/tenderPack';
const SAMPLE = `Mnquma Local Municipality. Corner King and Mthatha Street
BID NO: MNQ/SCM/68/24-25
PROJECT NAME: CLEANING OF CLUSTER FOUR
IN BUTTERWORTH FOR THREE YEARS
CLOSING DATE: 13/05/2025
CLOSING TIME: 12H00
   INDEX
   Description                         Page
1     Invitation to Tender MBD 1        3
2     Tax Clearance Requirements MBD 2   8
4     Declaration of Interest MBD 4     12
FORM A   COMPULSORY ENTERPRISE QUESTIONNAIRE
FORM B   POPI NOTICE AND CONSENT FORM
Attach a valid B-BBEE certificate or sworn affidavit and the CSD report.
Experience of firm (Maximum points obtainable 28)
Project Manager (Maximum points obtainable 13)
A firm must obtain a minimum of 50 points out of the 74 points.
Tenders must be deposited in the tender box in a sealed envelope.`;
test('tender pack reads cover fields, forms, statutory documents and technical scoring', () => {
  const p = analyseTenderPack(SAMPLE);
  assert.equal(p.reference, 'MNQ/SCM/68/24-25');
  assert.equal(p.issuer, 'Mnquma Local Municipality');
  assert.match(p.title || '', /CLEANING OF CLUSTER FOUR IN BUTTERWORTH/);
  assert.match(p.closing || '', /13\/05\/2025/);
  assert.ok(p.forms.some(f => f.code === 'FORM A'));
  assert.ok(p.forms.some(f => f.code === 'MBD 4'));
  assert.ok(p.documents.some(d => d.group === 'statutory' && /B-BBEE/.test(d.name)));
  assert.equal(p.technical.criteria.length, 2);
  assert.match(p.technical.threshold || '', /50 of 74/);
  assert.equal(p.tenderIndex.length, 3);
  assert.equal(p.thin, false);
});
test('tender pack flags a thin document', () => {
  assert.equal(analyseTenderPack('Invitation to bid. Supply of paper.').thin, true);
});
import { filingIndexText } from '../src/lib/utils/tenderPack';
test('filing contents is one numbered list with matching folder names', () => {
  const p = analyseTenderPack(SAMPLE);
  assert.ok(p.filingToc.length >= 5);
  assert.equal(p.filingToc[0].no, '01');
  assert.match(p.filingToc[0].folder, /^01_[A-Za-z0-9_]+$/);
  const txt = filingIndexText(p);
  for (const e of p.filingToc) assert.ok(txt.includes(e.folder));
});
import { crossCheckItems, usbFolderName } from '../src/lib/utils/tenderPack';
test('USB scheme and physical-vs-USB cross-check cover every tab', () => {
  const p = analyseTenderPack(SAMPLE);
  assert.equal(usbFolderName(p), 'MNQ_SCM_68_24_25_USB');
  const checks = crossCheckItems(p);
  for (const e of p.filingToc) assert.ok(checks.some(c => c.includes(`Tab ${e.no}`) && c.includes(`${e.folder}.pdf`)));
  assert.ok(checks.length > p.filingToc.length);
  const txt = filingIndexText(p);
  assert.match(txt, /USB COPY/);
  assert.match(txt, /CROSS-CHECK/);
});
import { buildZip } from '../src/lib/utils/zipStore';
import { usbZipItems } from '../src/lib/utils/tenderPack';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
test('USB zip holds one empty folder per tab and the index, and is a valid zip', () => {
  const p = analyseTenderPack(SAMPLE);
  const items = usbZipItems(p);
  const zip = buildZip(items);
  const f = path.join(os.tmpdir(), `usb-${Date.now()}.zip`);
  fs.writeFileSync(f, zip);
  const out = execFileSync('python3', ['-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip());print("\\n".join(z.namelist()))', f]).toString().split('\n');
  assert.equal(out[0], 'None');
  assert.ok(out.includes('MNQ_SCM_68_24_25_USB/00_READ_ME_Filing_Index.txt'));
  for (const e of p.filingToc) assert.ok(out.includes(`MNQ_SCM_68_24_25_USB/${e.folder}/`));
  fs.unlinkSync(f);
});
