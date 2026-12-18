import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapPortalRow } from '../src/lib/server/ocdsSync';
import { cidbQualifies, parseCidbGradings, rankTenderAgainstProfile } from '../src/lib/server/morningShortlist';
import { buildDigestEmail } from '../src/lib/server/shortlistEmail';
import { executeRfpPipeline } from '../src/lib/agents/mastraEngine';
import { detectCidbGrade } from '../src/lib/utils/extraRequirements';
import { preserveCidbEvidence } from '../src/lib/utils/cidbGradeText';
import { recordTenderRequirements, tenderForTenant } from '../src/lib/server/tenderRequirements';

const NOW = new Date('2026-12-18T10:00:00Z');
const CLOSING = '2099-01-01T10:00:00Z';
const REF = 'SYNTHETIC-DUAL/001';
const MANDATORY = '7CE and 6ME';
const MIXED = '7CE or 6CE/PE (or higher) and 5ME or 4ME/PE (or higher)';
const CHECKS = { csdRequired: true };
const rank = (cidbGradingRequired: string, cidbGrading: string) => rankTenderAgainstProfile({
  title: 'Synthetic tender', referenceNumber: REF, closingDate: CLOSING,
  cidbGradingRequired, extractedComplianceChecklist: CHECKS,
}, { cidbGrading, csdNumber: 'MAAA0123456' }, NOW)!;

test('a plain AND needs every CIDB class at its own minimum grade', () => {
  for (const [held, missing] of [['8CE','6ME'],['6ME','7CE'],['8CE and 5ME','6ME']]) {
    assert.equal(cidbQualifies(MANDATORY, held), false);
    const result = rank(MANDATORY, held);
    assert.notEqual(result.verdict, 'ready');
    assert.ok(result.gaps.some(gap => gap.includes(missing)), result.gaps.join(', '));
    const digest = buildDigestEmail({to:'synthetic@example.invalid',items:[result],
      feedUpdatedAt:NOW.toISOString(),unsubscribeUrl:'https://example.invalid/unsubscribe',appUrl:'https://example.invalid'});
    assert.ok(digest);
    assert.doesNotMatch(digest.text, /Looks ready/);
  }
  assert.equal(rank(MANDATORY, '8CE and 6ME').verdict, 'ready');
  assert.equal(cidbQualifies('8CE and 7CE', '7CE'), false);
});

test('mixed wording and ambiguous alternatives cannot become a green result', () => {
  for (const terms of [MIXED, '7CE / 6ME', '7CE; 6ME', '7CE or 6ME', '7CE PE and 6ME']) {
    const result = rank(terms, '8CE and 6ME');
    assert.equal(result.manualReview, true, terms);
    assert.notEqual(result.verdict, 'ready');
    assert.equal(cidbQualifies(terms, '8CE and 6ME'), false);
    const digest = buildDigestEmail({to:'synthetic@example.invalid',items:[result],
      feedUpdatedAt:NOW.toISOString(),unsubscribeUrl:'https://example.invalid/unsubscribe',appUrl:'https://example.invalid'});
    assert.ok(digest);
    assert.match(digest.text, /Manual review/);
    assert.doesNotMatch(digest.text, /Looks ready/);
  }
});

test('same-class alternatives still work, including clearly stated PE', () => {
  assert.deepEqual(parseCidbGradings('6CE/PE, 4ME / PE'), [
    { grade: 6, className: 'CE', pe: true }, { grade: 4, className: 'ME', pe: true },
  ]);
  assert.equal(rank('7CE or 6CE/PE', '6CE').verdict, 'close');
  assert.equal(rank('7CE or 6CE/PE', '6CE/PE').verdict, 'ready');
  assert.equal(rank('7CE or 6CE/PE', '5CE/PE').manualReview, true);
  assert.equal(cidbQualifies('Unreadable grading', '8CE'), false);
});

test('feed and document extraction keep a clear AND while a mixed clause stays unresolved', async () => {
  for (const [terms, expected] of [[MANDATORY,MANDATORY],[MIXED,'7CE; 6CE PE; 5ME; 4ME PE']]) {
    const description = `CIDB grading required: ${terms}`;
    const feed = mapPortalRow({id:9,tender_No:REF,description,department:'Synthetic',closing_Date:CLOSING,supportDocument:[]},NOW)!;
    assert.equal(detectCidbGrade(description), expected);
    assert.equal(feed.cidbGradingRequired, expected);
    const analyzed = await executeRfpPipeline({rawText:`Synthetic tender\nReference: ${REF}\n${description}`,
      referenceId:REF,companyProfile:{} as any,llmConfig:{provider:'statutory',modelId:'statutory'},allowCloudLlm:false});
    assert.equal(analyzed.record.cidbGradingRequired, expected);
    const old = new Map([[REF,{...feed,cidbGradingRequired:'7CE'}]]);
    await recordTenderRequirements(old,undefined,REF,'synthetic-owner',{
      cidbGradingRequired:'7CE', extractedComplianceChecklist:CHECKS,
    },NOW);
    assert.equal(tenderForTenant(old.get(REF),'synthetic-owner').cidbGradingRequired, expected);
    assert.notEqual(rank(expected,'8CE').verdict,'ready');
  }
});

test('conflicting logical readings stay manual instead of trusting the looser reading', () => {
  const grade=preserveCidbEvidence('7CE or 8CE','7CE and 8CE');
  assert.equal(grade,'7CE; 8CE');
  assert.equal(rank(grade!, '8CE').manualReview,true);
});
