import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapPortalRow } from '../src/lib/server/ocdsSync';
import { cidbQualifies, parseCidbGradings, rankTenderAgainstProfile } from '../src/lib/server/morningShortlist';
import { executeRfpPipeline } from '../src/lib/agents/mastraEngine';
import { detectCidbGrade } from '../src/lib/utils/extraRequirements';
import { recordTenderRequirements, tenderForTenant } from '../src/lib/server/tenderRequirements';

// Distilled grading clause from the municipal notice for Bethulie sewer works.
// Meeting both class groups does not verify briefing or the rest of the pack.
// Historical clock; nothing from this fixture goes into the live feed.
const REF = 'KLM/BET/SEWR/02/25-26';
const GRADE = '7CE or 6CE/PE (or higher) and 5ME or 4ME/PE (or higher)';
const NOW = new Date('2026-06-01T08:00:00Z');
const CLOSING = '2026-06-15T10:00:00Z';
const DESCRIPTION = `CIDB grading required: ${GRADE}`;
const feed = mapPortalRow({
  id: 19, tender_No: REF, description: DESCRIPTION, department: 'Kopanong',
  closing_Date: CLOSING, supportDocument: [],
}, NOW)!;

test('slash-form PE is conditional and never matches a plain lower grade', () => {
  assert.deepEqual(parseCidbGradings('6CE/PE, 4ME / PE'), [
    { grade: 6, className: 'CE', pe: true },
    { grade: 4, className: 'ME', pe: true },
  ]);
  assert.equal(cidbQualifies('7CE or 6CE/PE', '6CE'), false);
  assert.equal(cidbQualifies('7CE or 6CE/PE', '6CE/PE'), true);
  assert.equal(cidbQualifies('7CE or 6CE/PE', '5CE/PE'), false);
  const item = rankTenderAgainstProfile({
    closingDate: CLOSING, cidbGradingRequired: '7CE or 6CE/PE',
    extractedComplianceChecklist: { csdRequired: true },
  }, { cidbGrading: '6CE/PE', csdNumber: 'MAAA0123456' }, NOW)!;
  assert.equal(item.manualReview, true);
  assert.ok(item.review.some((gap) => gap.includes('PE route')));
});

function assertUnresolved(terms: string) {
  for (const cidbGrading of ['7CE', '5ME', '6CE', '7CE, 5ME', '6CE/PE, 4ME/PE']) {
    assert.equal(cidbQualifies(terms, cidbGrading), false);
    const item = rankTenderAgainstProfile({
      closingDate: CLOSING, cidbGradingRequired: terms,
      extractedComplianceChecklist: { csdRequired: true },
    }, { cidbGrading, csdNumber: 'MAAA0123456' }, NOW)!;
    assert.equal(item.manualReview, true);
    assert.equal(item.verdict, 'close');
    assert.ok(!item.met.some((fact) => fact.includes('CIDB grading')));
  }
}

test('official compound clause requires manual logic through both ingestion paths', () => {
  const candidates = '7CE; 6CE PE; 5ME; 4ME PE';
  assert.equal(detectCidbGrade(DESCRIPTION), candidates);
  assert.equal(feed.cidbGradingRequired, candidates);
  assertUnresolved(GRADE);
  assertUnresolved(feed.cidbGradingRequired!);
  assert.equal(cidbQualifies('7CE and 8CE', '7CE'), false);
});

test('rule-based document analysis keeps all grading terms in the saved reading', async () => {
  const result = await executeRfpPipeline({
    rawText: `Kopanong Local Municipality\nReference: ${REF}\n${DESCRIPTION}`,
    referenceId: REF,
    companyProfile: {} as any,
    llmConfig: { provider: 'statutory', modelId: 'statutory' },
    allowCloudLlm: false,
  });
  assert.equal(result.record.cidbGradingRequired, '7CE; 6CE PE; 5ME; 4ME PE');
  assertUnresolved(result.record.cidbGradingRequired!);
});

test('old one-grade feed and account readings cannot narrow retained public terms', async () => {
  const store = new Map([[REF, { ...feed, cidbGradingRequired: '7CE' }]]);
  assert.equal(await recordTenderRequirements(store, undefined, REF, 'synthetic-owner', {
    cidbGradingRequired: '7CE',
    extractedComplianceChecklist: { csdRequired: true },
  }, NOW), true);
  const view = tenderForTenant(store.get(REF), 'synthetic-owner');
  assert.equal(view.cidbGradingRequired, '7CE; 6CE PE; 5ME; 4ME PE');
  assertUnresolved(view.cidbGradingRequired);
});
