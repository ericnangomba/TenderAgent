/**
 * Regression: the checklist must match what the tender document itself says.
 * Fixtures are the extracted text of five real public tenders downloaded from
 * etenders.gov.za (Dec 2026). Expected values were read from the PDFs by hand.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { executeRfpPipeline } from '../src/lib/agents/mastraEngine';
import { detectPointsSystem, detectCidbGrade, findExtraRequirements } from '../src/lib/utils/extraRequirements';
import { findSourceClauses } from '../src/lib/utils/sourceClauses';

const STATUTORY = { provider: 'statutory', modelId: 'gemma2-local' } as const;
const load = (n: string) => zlib.gunzipSync(fs.readFileSync(new URL(`./fixtures/real/${n}.txt.gz`, import.meta.url))).toString();
const norm = (s: string) => s.replace(/\s+/g, ' ');

const DOCS = {
  ekurhuleni: load('ekurhuleni-af-01-2027'), // catering, City of Ekurhuleni
  capetown: load('capetown-135g'),           // supplies, City of Cape Town
  eskom: load('eskom-security'),             // security services, Eskom
  acsa: load('acsa-75094-cidb'),             // electrical works, ACSA, CIDB 3EB
  gde: load('gde-065')                       // Gauteng Education
};

test('points system: the stated one wins, a choice of two is left unstated', () => {
  assert.equal(detectPointsSystem(DOCS.ekurhuleni).system, '80/20', 'says "(80/20) system shall be applicable", not 90/10');
  assert.equal(detectPointsSystem(DOCS.capetown).system, '80/20');
  assert.equal(detectPointsSystem(DOCS.acsa).system, '80/20');
  assert.equal(detectPointsSystem(DOCS.eskom).system, null, '"either the 90/10 or 80/20 ... will be applicable" decides nothing');
  assert.equal(detectPointsSystem('The value is estimated to exceed R50 million.').system, '90/10');
  assert.equal(detectPointsSystem('Value is estimated to not exceed R50 million.').system, '80/20');
  assert.equal(detectPointsSystem('Nothing about points here.').system, null);
});

test('CIDB: only a real grade next to CIDB wording, never 2ND or 8GB', () => {
  assert.equal(detectCidbGrade(DOCS.acsa), '3EB');
  for (const n of ['ekurhuleni', 'capetown', 'eskom', 'gde'] as const) assert.equal(detectCidbGrade(DOCS[n]), null, n);
  assert.equal(detectCidbGrade('Delivery by the 2ND of June. Laptop with 8GB RAM.'), null);
  assert.equal(detectCidbGrade('Tenderers need a CIDB contractor grading of 6CE PE or higher.'), '6CE PE');
  assert.equal(detectCidbGrade('Bring a 6CE style approach.'), null, 'a grade-shaped token away from CIDB wording is ignored');
});

test('the full pipeline on the Ekurhuleni catering tender: 80/20, no CIDB, no invented grade', async () => {
  const r = await executeRfpPipeline({ rawText: DOCS.ekurhuleni, referenceId: 'A-F 01- 2027', llmConfig: STATUTORY });
  assert.equal(r.record.evaluationCriteria.preferencePointsSystem, '80/20');
  assert.ok(!r.record.cidbGradingRequired);
  const c = r.record.extractedComplianceChecklist;
  assert.equal(c.sarsPinRequired&&c.coidaRequired,true);
  // This public fixture's CSD wording includes a conditional alternative,
  // and its B-BBEE evidence includes specific-goals/preference claims.
  // They must not be silently promoted to blanket mandatory flags.
  assert.ok(r.record.complianceReliability.requirements.some((x:any)=>x.key==='csd'&&x.effect==='conditional')||r.record.complianceReliability.unknowns.length>0);
  assert.equal(r.record.complianceReliability.requiresManualReview,true);
});

test('the full pipeline on the ACSA works tender keeps its real CIDB grade', async () => {
  const r = await executeRfpPipeline({ rawText: DOCS.acsa, referenceId: '75094', llmConfig: STATUTORY });
  assert.equal(r.record.cidbGradingRequired, '3EB');
  assert.equal(r.record.evaluationCriteria.preferencePointsSystem, '80/20');
});

test('Eskom: points left unstated, no CIDB grade', async () => {
  const r = await executeRfpPipeline({ rawText: DOCS.eskom, referenceId: 'E3913GXMPKOM', llmConfig: STATUTORY });
  assert.notEqual(r.record.evaluationCriteria.preferencePointsSystem, '90/10');
  assert.notEqual(r.record.evaluationCriteria.preferencePointsSystem, '80/20');
  assert.ok(!r.record.cidbGradingRequired);
});

test('extra requirements are real passages from the document, with a page', () => {
  const byKey = (t: string) => Object.fromEntries(findExtraRequirements(t).map(e => [e.key, e]));
  for (const [name, text] of Object.entries(DOCS)) {
    for (const e of findExtraRequirements(text)) {
      const q = norm(e.quote).replace(/^\.\.\. /, '').replace(/ \.\.\.$/, '').split(' | ')[0];
      assert.ok(norm(text.replace(/^\s*--\s*\d+ of \d+\s*--\s*$/gm, '')).includes(q), `${name}/${e.key}: quote is verbatim from the text`);
      assert.ok(e.page && e.page >= 1, `${name}/${e.key}: has a page`);
    }
  }
  const ek = byKey(DOCS.ekurhuleni);
  assert.match(ek.municipal.quote, /Non-submission of municipal account, not older than three months/);
  assert.match(ek.forms.detail!, /Form G/);
  assert.match(ek.insurance.quote, /insurance/i);
  assert.equal(ek.validity.detail, '120 days');
  assert.equal(byKey(DOCS.capetown).validity.detail, '120 days');
  assert.match(byKey(DOCS.capetown).municipal.quote, /owe any municipal rates/);
  assert.equal(byKey(DOCS.eskom).validity.detail, '120 days');
  assert.equal(byKey(DOCS.eskom).functionality.detail, 'threshold 70%');
  assert.match(byKey(DOCS.eskom).insurance.quote, /public liability insurance/);
  assert.equal(byKey(DOCS.acsa).validity.detail, '84 days');
  assert.equal(byKey(DOCS.gde).validity.detail, '180 days');
  assert.equal(byKey(DOCS.gde).insurance.quote.includes('Unemployment'), false);
});

test('no extra requirement is invented when the text is silent', () => {
  assert.deepEqual(findExtraRequirements('Provision of cleaning services. Closing date 15 December 2026.'), []);
  assert.equal(findExtraRequirements('The bid bond must remain valid for 30 days after closing.').some(e => e.key === 'validity'), false, 'a bond period is not the bid validity');
  assert.equal(findExtraRequirements('Contributions to the Unemployment Insurance Fund are due.').some(e => e.key === 'insurance'), false);
});

test('page numbers follow the footer markers: text after "-- 7 of 105 --" is page 8', () => {
  const c = findSourceClauses(DOCS.ekurhuleni).csd!;
  assert.equal(c.page, 8, 'verified against the PDF: the TCS/CSD line is on page 8');
});

test('COIDA is not triggered by the letters "FEM" inside other words', async () => {
  const r = await executeRfpPipeline({ rawText: 'Supply of uniforms for female staff. BID NUMBER: UNI-2026-01. Closing date: 15 December 2026.', referenceId: 'X', llmConfig: STATUTORY });
  assert.equal(r.record.extractedComplianceChecklist.coidaRequired, false);
});

test('the analysis record carries the extra requirements from the FULL text, not the 2000-character excerpt', async () => {
  const r = await executeRfpPipeline({ rawText: DOCS.ekurhuleni, referenceId: 'A-F 01- 2027', llmConfig: STATUTORY });
  const keys = (r.record.extraRequirements || []).map((e: { key: string }) => e.key);
  assert.ok(keys.includes('municipal') && keys.includes('forms') && keys.includes('insurance'), keys.join(','));
  assert.ok(r.record.rawTextExcerpt!.length <= 2000);
});
