import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProposalDoc,
  buildProposalText,
  buildTechnicalProposalDraft,
  computeBudget,
  findContractPeriod,
  money,
  PROPOSAL_DISCLAIMER
} from '../src/lib/utils/technicalProposal';

const syntheticTender = {
  referenceNumber: 'SYNTH-TA-001',
  title: 'Supply and delivery of office furniture',
  issuingDepartment: 'Example Local Municipality',
  closingDate: '2027-02-15T11:00:00.000Z',
  rawTextExcerpt: 'The contract will be for a period of 36 months from the date of award. Bidders must demonstrate relevant experience.',
  submissionPack: {
    summary: ['Price schedule (SBD 3.1)', 'Technical proposal with methodology'],
    technical: {
      threshold: 'at least 60 of 100 points',
      criteria: [
        { name: 'Methodology and approach', points: 30 },
        { name: 'Experience on similar contracts', points: 25 }
      ],
      requirements: [
        { text: 'Bidders must provide CVs of key personnel who will deliver the contract.', source: 'Bidders must provide CVs of key personnel who will deliver the contract.' }
      ],
      contents: ['1. Cover page', '2. Methodology']
    }
  }
};

const confirmedProfile = {
  companyName: 'Example Trading (Pty) Ltd',
  registrationNumber: '2020/123456/07',
  csdNumber: 'MAAA0123456',
  taxComplianceStatusPin: '',
  bbbeeLevel: 2,
  bbbeeType: 'QSE' as const,
  cidbGrading: '',
  coidaGoodStandingValid: false,
  coidaExpiryDate: '',
  contactEmail: 'bids@example.co.za',
  contactPhone: '021 000 0000',
  province: 'Western Cape'
};

test('a draft with no profile invents no company facts and lists them as gaps', () => {
  const draft = buildTechnicalProposalDraft({ tender: syntheticTender });
  const text = buildProposalText(draft);
  assert.match(text, /\[Registered company name - add it in your profile\]/);
  assert.match(text, /\[Contact email - add it in your profile\]/);
  assert.ok(draft.gaps.some(g => g.id === 'companyName'));
  assert.ok(draft.gaps.some(g => g.id === 'contactEmail'));
  assert.ok(draft.gaps.some(g => g.id === 'no-lines'));
  // Nothing that looks like a claim about the bidder.
  assert.doesNotMatch(text, /we have (?:over |more than )?\d+ years/i);
  assert.doesNotMatch(text, /ISO ?\d{4,5}/i);
  assert.doesNotMatch(text, /our (?:accredited|award-winning)/i);
});

test('sections follow what the tender actually states, with its points', () => {
  const draft = buildTechnicalProposalDraft({ tender: syntheticTender, profile: confirmedProfile });
  const titles = draft.sections.map(s => s.title);
  assert.ok(titles.some(t => /Methodology and approach \(30 points\)/.test(t)));
  assert.ok(titles.some(t => /Experience on similar contracts \(25 points\)/.test(t)));
  const methodology = draft.sections.find(s => s.title.startsWith('Methodology'))!;
  assert.equal(methodology.origin, 'tender_criteria');
  assert.equal(methodology.points, 30);
  assert.match(methodology.body, /\[Write your response to this criterion/);
  // The tender's own wording is carried into the requirements section.
  const req = draft.sections.find(s => s.id === 'stated-requirements')!;
  assert.match(req.body, /Bidders must provide CVs of key personnel/);
  // Confirmed profile facts appear, labelled as declared rather than verified.
  const cover = draft.sections.find(s => s.id === 'cover')!;
  assert.match(cover.body, /Example Trading \(Pty\) Ltd/);
  assert.match(cover.body, /saved as Level 2 \(QSE\)/);
  assert.match(cover.body, /FROM THE COMPANY PROFILE SAVED IN YOUR ACCOUNT/);
  assert.match(cover.body, /not entered or confirmed in this draft/);
  assert.match(cover.body, /has not verified any of it/);
  assert.doesNotMatch(cover.body, /confirmed by you|you confirmed/i);
});

test('a tender with no technical criteria says so instead of inventing sections', () => {
  const draft = buildTechnicalProposalDraft({ tender: { referenceNumber: 'SYNTH-EMPTY' }, profile: confirmedProfile });
  const approach = draft.sections.find(s => s.id === 'technical-approach')!;
  assert.match(approach.body, /did not state technical evaluation criteria/);
  assert.ok(draft.gaps.some(g => g.id === 'no-technical-criteria'));
  assert.equal(draft.sections.filter(s => s.origin === 'tender_criteria').length, 0);
});

test('budget arithmetic is the bidder\'s own quantities and rates, rounded to cents', () => {
  const budget = computeBudget({
    months: 12,
    vat: 'excluded',
    vatRate: 15,
    lines: [
      { id: 'a', description: 'Monthly support', unit: 'month', basis: 'per_month', quantity: null, rate: 1000 },
      { id: 'b', description: 'Delivery', unit: 'each', basis: 'once', quantity: 3, rate: 500 },
      { id: 'c', description: 'Odd rate', unit: 'each', basis: 'once', quantity: 3, rate: 33.335 }
    ]
  });
  assert.equal(budget.lines[0].amount, 12000);
  assert.equal(budget.lines[1].amount, 1500);
  assert.equal(budget.lines[2].amount, 100.01);
  assert.equal(budget.subtotal, 13600.01);
  assert.equal(budget.vatAmount, 2040);
  assert.equal(budget.total, 15640.01);
  assert.equal(budget.completeLines, 3);
  assert.equal(budget.incompleteLines, 0);
});

test('an incomplete line is left out of the subtotal and named as a gap', () => {
  const budget = computeBudget({
    months: 6,
    vat: 'excluded',
    vatRate: 15,
    lines: [
      { id: 'a', description: 'Monthly support', unit: 'month', basis: 'per_month', quantity: null, rate: 2000 },
      { id: 'b', description: 'Training', unit: 'each', basis: 'once', quantity: 2, rate: null }
    ]
  });
  assert.equal(budget.lines[1].complete, false);
  assert.match(String(budget.lines[1].problem), /Enter your rate/);
  assert.equal(budget.subtotal, 12000);
  assert.equal(budget.incompleteLines, 1);
  assert.match(budget.notes.join(' '), /subtotal covers only the completed lines/);
});

test('a monthly line without a contract period is not totalled', () => {
  const budget = computeBudget({
    months: null,
    lines: [{ id: 'a', description: 'Monthly support', unit: 'month', basis: 'per_month', quantity: null, rate: 2000 }]
  });
  assert.equal(budget.lines[0].amount, null);
  assert.match(String(budget.lines[0].problem), /contract period is not set/i);
  assert.equal(budget.subtotal, null);
  assert.equal(budget.total, null);
});

test('no lines, no totals, and no rate is ever filled in', () => {
  const draft = buildTechnicalProposalDraft({ tender: syntheticTender, profile: confirmedProfile, months: 36 });
  assert.equal(draft.budget.lines.length, 0);
  assert.equal(draft.budget.subtotal, null);
  assert.equal(draft.budget.vatAmount, null);
  assert.equal(draft.budget.total, null);
  const commercial = draft.sections.find(s => s.id === 'commercial')!;
  assert.doesNotMatch(commercial.body, /R \d/);
  assert.match(commercial.body, /No line has been created for you/);
  assert.match(commercial.body, /fills in no rates and gives no price estimate/);
});

test('VAT is only calculated when the bidder says how prices are stated', () => {
  const unset = computeBudget({ months: 1, lines: [{ id: 'a', description: 'Support', unit: 'month', basis: 'per_month', quantity: null, rate: 100 }] });
  const noRate = computeBudget({ months: 1, vat: 'excluded', lines: [{ id: 'a', description: 'Support', unit: 'month', basis: 'per_month', quantity: null, rate: 100 }] });
  assert.equal(noRate.vatRate, null);
  assert.equal(noRate.vatAmount, null);
  assert.equal(noRate.total, null);
  assert.match(noRate.notes.join(' '), /No VAT rate is assumed/);
  assert.equal(unset.vat, 'not_stated');
  assert.equal(unset.vatAmount, null);
  assert.equal(unset.total, null);
  assert.match(unset.notes.join(' '), /VAT treatment is not set/);

  const included = computeBudget({ months: 1, vat: 'included', vatRate: 15, lines: [{ id: 'a', description: 'Support', unit: 'month', basis: 'per_month', quantity: null, rate: 1150 }] });
  assert.equal(included.subtotal, 1150);
  assert.equal(included.vatAmount, 150);
  assert.equal(included.total, 1150);
});

test('the contract period comes only from the document text', () => {
  assert.equal(findContractPeriod('The contract will be for a period of 36 months from the date of award.')?.months, 36);
  assert.equal(findContractPeriod('Duration: 24 months')?.months, 24);
  assert.equal(findContractPeriod('The appointment is for three (3) years.')?.months, 36);
  assert.equal(findContractPeriod('A 12-month contract is envisaged.')?.months, 12);
  assert.equal(findContractPeriod('Bidders must submit a price schedule.'), null);
  assert.equal(findContractPeriod(''), null);
  assert.equal(findContractPeriod(undefined), null);

  const draft = buildTechnicalProposalDraft({ tender: syntheticTender, profile: confirmedProfile });
  assert.equal(draft.budget.months, 36);
  assert.equal(draft.budget.monthsProvisional, true);
  assert.match(draft.budget.monthsSource || '', /period of 36 months/);
  const monthly = buildTechnicalProposalDraft({
    tender: syntheticTender, profile: confirmedProfile,
    lines: [{ id: 'a', description: 'Monthly support', unit: '', basis: 'per_month', quantity: null, rate: 1000 }]
  });
  assert.equal(monthly.budget.lines[0].amount, null);
  assert.match(String(monthly.budget.lines[0].problem), /Confirm the contract period/);
  assert.ok(monthly.gaps.some(g => g.id === 'period-confirm'));
  const confirmed = buildTechnicalProposalDraft({
    tender: syntheticTender, profile: confirmedProfile, monthsConfirmed: true,
    lines: [{ id: 'a', description: 'Monthly support', unit: '', basis: 'per_month', quantity: null, rate: 1000 }]
  });
  assert.equal(confirmed.budget.monthsProvisional, false);
  assert.equal(confirmed.budget.lines[0].amount, 36000);
  const noPeriod = buildTechnicalProposalDraft({ tender: { referenceNumber: 'SYNTH-NP', title: 'Cleaning' }, profile: confirmedProfile });
  assert.equal(noPeriod.budget.months, null);
  assert.ok(noPeriod.gaps.some(g => g.id === 'period'));
});

test('a period the bidder typed keeps the tender sentence for reference, and a once-off line reads without a fake unit', () => {
  const explicit = buildTechnicalProposalDraft({ tender: syntheticTender, profile: confirmedProfile, months: 24 });
  assert.equal(explicit.budget.months, 24);
  assert.equal(explicit.budget.monthsProvisional, false, 'a period the bidder typed is theirs');
  assert.match(explicit.budget.monthsSource || '', /period of 36 months/);
  const draft = buildTechnicalProposalDraft({
    tender: syntheticTender,
    profile: confirmedProfile,
    months: 36,
    vat: 'excluded',
    vatRate: 15,
    lines: [
      { id: 'a', description: 'Monthly support', unit: '', basis: 'per_month', quantity: null, rate: 1500 },
      { id: 'b', description: 'Delivery and installation', unit: '', basis: 'once', quantity: 3, rate: 450 }
    ]
  });
  const commercial = draft.sections.find(s => s.id === 'commercial')!;
  assert.match(commercial.body, /Delivery and installation: 3 x R 450\.00 = R 1 350\.00/);
  assert.match(commercial.body, /Monthly support: 36 months x R 1 500\.00 = R 54 000\.00/);
  assert.doesNotMatch(commercial.body, /3 month x/);
});

test('exports keep the draft warning, the gaps and the escaping', () => {
  const draft = buildTechnicalProposalDraft({
    tender: { ...syntheticTender, referenceNumber: 'SYNTH-<b>', title: '<img src=x onerror=alert(1)> & "text"' },
    profile: confirmedProfile,
    months: 12,
    vat: 'excluded',
    vatRate: 15,
    lines: [{ id: 'a', description: 'Support <script>bad</script>', unit: 'month', basis: 'per_month', quantity: null, rate: 1000 }]
  });
  const text = buildProposalText(draft);
  assert.ok(text.startsWith(PROPOSAL_DISCLAIMER));
  assert.match(text, /BEFORE YOU SEND THIS/);
  assert.match(text, /Subtotal: R 12 000\.00/);
  assert.match(text, /VAT at 15%: R 1 800\.00/);
  assert.match(text, /Total including VAT: R 13 800\.00/);

  const doc = buildProposalDoc(draft);
  assert.match(doc, /Not ready for submission|NOT READY FOR SUBMISSION/);
  assert.match(doc, /&lt;img/);
  assert.match(doc, /&lt;script&gt;/);
  assert.doesNotMatch(doc, /<img|<script>/);
  assert.match(doc, /Before you send this/);
  assert.match(doc, /R 12 000\.00/);
});

test('money reads as rand with space thousands and two decimals', () => {
  assert.equal(money(0), 'R 0.00');
  assert.equal(money(15525), 'R 15 525.00');
  assert.equal(money(1234567.891), 'R 1 234 567.89');
  assert.equal(money(33.335), 'R 33.34');
});
