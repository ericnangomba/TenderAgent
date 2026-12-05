import test from 'node:test';
import assert from 'node:assert/strict';
import { findSourceClauses } from '../src/lib/utils/sourceClauses.ts';
import { SAMPLE_ANALYSIS_EXCERPT } from '../src/lib/data/sampleAnalysisPreview.ts';
import { executeRfpPipeline } from '../src/lib/agents/mastraEngine.ts';

const norm = (s: string) => s.replace(/^\.\.\. /, '').replace(/ \.\.\.$/, '');

test('every clause is a verbatim slice of the source text (synthetic sample)', () => {
  const map = findSourceClauses(SAMPLE_ANALYSIS_EXCERPT);
  for (const key of ['csd', 'sars', 'bbbee', 'coida', 'sbd1', 'sbd4', 'sbd61', 'briefing'] as const) {
    assert.ok(map[key], `${key} has a clause`);
    assert.ok(SAMPLE_ANALYSIS_EXCERPT.includes(norm(map[key]!.clause)), `${key} clause is verbatim`);
  }
  assert.match(map.csd!.clause, /Central Supplier Database/);
  assert.match(map.sars!.clause, /TCS\) PIN/);
});

test('items absent from the text get no clause (nothing invented)', () => {
  const map = findSourceClauses('Supply of chairs. Bidders must submit an SBD 1 form.');
  assert.equal(map.csd, undefined);
  assert.equal(map.cidb, undefined);
  assert.ok(map.sbd1);
});

test('obligation sentence wins over a passing mention; page markers are honoured', () => {
  const text = 'Page one intro mentions CSD in passing.\n\n-- 1 of 3 --\nBidders must submit a valid CSD report with the bid.';
  const c = findSourceClauses(text).csd!;
  assert.match(c.clause, /must submit/);
  assert.equal(c.page, 2);
});

test('no page number invented when the text has no page markers', () => {
  assert.equal(findSourceClauses('Bidders must submit a CSD report.').csd!.page, undefined);
});

test('long clauses are trimmed around the match, still verbatim', () => {
  const filler = 'word '.repeat(200);
  const text = `${filler}bidders must submit CSD registration ${filler}`;
  const c = findSourceClauses(text).csd!;
  assert.ok(c.clause.length < 360);
  assert.ok(c.clause.includes('CSD'));
  assert.ok(text.includes(norm(c.clause)));
});

test('pipeline attaches sourceClauses to the record (rule-based path, synthetic tender)', async () => {
  const res = await executeRfpPipeline({
    rawText: SAMPLE_ANALYSIS_EXCERPT,
    referenceId: 'EXAMPLE/2026/001',
    companyProfile: {} as any,
    llmConfig: { provider: 'statutory', modelId: 'statutory' } as any,
    allowCloudLlm: false,
  } as any);
  const sc = (res.record as any).sourceClauses;
  assert.ok(sc?.csd?.clause.includes('Central Supplier Database'));
  assert.ok(sc?.sars);
});
