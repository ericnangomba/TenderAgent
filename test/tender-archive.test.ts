/**
 * The tender archive: what a real sync stored must still be shown after an
 * outage, a restart, or to a person who signed up five minutes ago.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb } from 'pg-mem';
import {
  createMemoryTenderArchive,
  createPostgresTenderArchive,
  archiveTenders,
} from '../src/lib/server/tenderArchive';
import { startTestApp, stopTestApp, signup } from './helpers';

function record(ref: string, closingDate: string, extra: any = {}): any {
  return {
    referenceNumber: ref,
    title: `Tender ${ref}`,
    closingDate,
    issuingDepartment: 'City of X',
    province: 'Western Cape',
    category: 'ICT & Technology',
    estimatedBudget: '',
    rawTextExcerpt: 'Supply of laptops',
    sourceUrl: 'https://www.etenders.gov.za/x',
    documents: [],
    source: 'National Treasury eTenders portal (etenders.gov.za)',
    requirementsKnown: false,
    publishedAt: null,
    ...extra,
  };
}

test('memory archive keeps usable tenders and ignores records it could not show', async () => {
  const archive = createMemoryTenderArchive();
  const written = await archiveTenders(archive, [
    record('A', '2026-12-20T10:00:00Z'),
    record('B', '2026-12-21T10:00:00Z'),
    { referenceNumber: 'C' },                 // no closing date: cannot be shown
    { referenceNumber: 'D', closingDate: 'not a date' },
  ]);
  assert.equal(written, 2);
  assert.deepEqual((await archive.readAll()).map(r => r.referenceNumber).sort(), ['A', 'B']);

  // A later sync refreshes the same reference instead of adding a duplicate.
  await archive.upsert([record('A', '2026-12-22T10:00:00Z', { title: 'Updated' })]);
  const again = await archive.readAll();
  assert.equal(again.length, 2);
  assert.equal(again.find(r => r.referenceNumber === 'A')?.title, 'Updated');
});

test('postgres archive keeps one row per reference and is there for the next process', async () => {
  const db = newDb();
  const pool: any = new (db.adapters.createPg().Pool)();
  const archive = createPostgresTenderArchive(pool);
  assert.equal(await archive.upsert([record('P1', '2026-12-20T10:00:00Z'), record('P2', '2026-12-18T10:00:00Z')]), 2);
  await archive.upsert([record('P1', '2026-12-20T10:00:00Z', { title: 'Refreshed' })]);

  // A new process reading the same database: the list is still there.
  const nextProcess = createPostgresTenderArchive(pool);
  const rows = await nextProcess.readAll();
  assert.equal(rows.length, 2, 'one row per reference');
  assert.equal(rows.find(r => r.referenceNumber === 'P1')?.title, 'Refreshed');
  assert.deepEqual(rows.map(r => r.referenceNumber), ['P1', 'P2'], 'most recently closing first');
});

test('a stored list is served when this process has nothing in memory', async () => {
  const t = await startTestApp();
  try {
    t.tenderStore.clear(); // a restart during an outage: the cache is empty
    await t.foundation.repos.tenderArchive!.upsert([
      record('ARCH/OPEN', '2099-01-01T10:00:00Z'),
      record('ARCH/CLOSED', '2026-12-01T10:00:00Z'),
    ]);

    const r = await fetch(`${t.baseUrl}/api/scrape`);
    const body = await r.json();
    assert.equal(body.success, true);
    assert.deepEqual(
      body.leads.map((l: any) => l.referenceNumber),
      ['ARCH/OPEN', 'ARCH/CLOSED'],
      'open tenders first, then closed ones as history',
    );
    assert.equal(body.leads[0].closed, false);
    assert.equal(body.leads[1].closed, true);
    assert.equal(body.openCount, 1);
    assert.equal(body.closedCount, 1);
    assert.ok(body.asOf, 'the page is told when the list is from');
    assert.equal(body.live, true);
  } finally {
    await stopTestApp(t);
  }
});

test('a brand-new account sees the stored tenders, ranked, with the date they are from', async () => {
  const t = await startTestApp();
  try {
    t.tenderStore.clear();
    await t.foundation.repos.tenderArchive!.upsert([
      record('ARCH/7CE', '2099-01-01T10:00:00Z', { cidbGradingRequired: '7CE' }),
      record('ARCH/CLOSED', '2026-12-01T10:00:00Z'),
    ]);

    const a = await signup(t.baseUrl, 'archive-newcomer@example.co.za');
    const r = await fetch(`${t.baseUrl}/api/shortlist`, { headers: { cookie: a.cookie } });
    const body = await r.json();
    assert.equal(body.success, true);
    assert.equal(body.storedCount, 2, 'the stored list is what the new account sees');
    assert.equal(body.openCount, 1);
    assert.deepEqual(body.items.map((i: any) => i.referenceNumber), ['ARCH/7CE'], 'a closed tender is never shortlisted');
    assert.equal(body.items[0].verdict, 'unchecked', 'no profile saved yet: it never claims ready');
    assert.ok(body.asOf, 'the response says when the list is from');
  } finally {
    await stopTestApp(t);
  }
});

test('an empty archive leaves the feed honestly empty rather than invented', async () => {
  const t = await startTestApp();
  try {
    t.tenderStore.clear();
    const r = await fetch(`${t.baseUrl}/api/scrape`);
    const body = await r.json();
    assert.equal(body.count, 0);
    assert.deepEqual(body.leads, []);
  } finally {
    await stopTestApp(t);
  }
});

test('the stored list can drop one account\'s readings and leave everyone else\'s', async () => {
  const reading = (at: string) => ({ extractedComplianceChecklist: { csdRequired: true }, requirementsReadAt: at });
  const db = newDb();
  const pool: any = new (db.adapters.createPg().Pool)();
  const archive = createPostgresTenderArchive(pool);
  await archive.upsert([
    record('P1', '2026-12-20T10:00:00Z', { requirementsByTenant: { 'tenant-a': reading('2026-12-15T10:00:00Z'), 'tenant-b': reading('2026-12-15T11:00:00Z') } }),
    record('P2', '2026-12-18T10:00:00Z', { requirementsByTenant: { 'tenant-a': reading('2026-12-15T12:00:00Z') } }),
    record('P3', '2026-12-19T10:00:00Z'),
  ]);

  assert.equal(await archive.removeTenantReadings('tenant-a'), 2);

  const rows = await archive.readAll();
  const p1: any = rows.find(r => r.referenceNumber === 'P1');
  const p2: any = rows.find(r => r.referenceNumber === 'P2');
  const p3: any = rows.find(r => r.referenceNumber === 'P3');
  assert.equal(p1.requirementsByTenant['tenant-a'], undefined);
  assert.ok(p1.requirementsByTenant['tenant-b'], "another account's reading is untouched");
  assert.equal(p2.requirementsByTenant, undefined, 'the last reading going leaves no empty map behind');
  assert.equal(p3.requirementsByTenant, undefined);
  assert.equal(p1.title, 'Tender P1', 'the tender itself is not disturbed');
  assert.equal(await archive.removeTenantReadings('tenant-a'), 0, 'nothing left to remove is not an error');
});
