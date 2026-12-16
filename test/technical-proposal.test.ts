import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProposalDoc,
  buildProposalText,
  buildTechnicalProposalDraft,
  computeBudget,
  findContractPeriod,
  findTenderReference,
  isPlaceholderReference,
  money,
  PROPOSAL_DISCLAIMER,
  readContractPeriod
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

test('a two-year contract is read as 24 months, never as 2', () => {
  // The defect: "2-year contract" was read as 2 months, which understates a bid.
  assert.equal(findContractPeriod('A 2-year contract is envisaged.')?.months, 24);
  assert.equal(findContractPeriod('The contract will be for a period of 2 years from the date of award.')?.months, 24);
  assert.equal(findContractPeriod('The contract is for two years.')?.months, 24);
  assert.equal(findContractPeriod('The contract is for 2 years.')?.months, 24);
  assert.equal(findContractPeriod('The contract is for 24 months.')?.months, 24);
  assert.equal(findContractPeriod('The contract is for twenty-four (24) months.')?.months, 24);
  assert.equal(findContractPeriod('The appointment is for three (3) years.')?.months, 36);
  // A period stated in months stays in months: no conversion in either direction.
  assert.equal(findContractPeriod('The contract period is 2 months.')?.months, 2);
  assert.equal(findContractPeriod('The contract period is 36 months.')?.months, 36);
  // Experience and delivery deadlines are not contract periods.
  assert.equal(findContractPeriod('Bidders must have 10 years of experience in similar contracts.'), null);
  assert.equal(findContractPeriod('The service must be delivered within 12 months of award.'), null);

  const draft = buildTechnicalProposalDraft({
    tender: { ...syntheticTender, rawTextExcerpt: 'A 2-year contract is envisaged.' },
    profile: confirmedProfile,
    monthsConfirmed: true,
    lines: [{ id: 'a', description: 'Monthly support', unit: '', basis: 'per_month', quantity: null, rate: 1000 }]
  });
  assert.equal(draft.budget.months, 24);
  assert.equal(draft.budget.lines[0].amount, 24000, 'a 2-year contract prices 24 months, not 2');
});

test('a warranty, maintenance, guarantee or defect period is never used as the contract period', () => {
  const cases: Array<[string, number]> = [
    ['This is a 24-month contract with a 12-month warranty period.', 24],
    ['A 12-month warranty period applies. The contract period is 24 months.', 24],
    ['The contract period is 24 months. The warranty period is 12 months.', 24],
    ['The defect liability period is 12 months. The contract period is 24 months.', 24],
    ['The maintenance period is 6 months and the service period is 36 months.', 36],
    ['The guarantee period is 12 months, and the engagement period is 24 months.', 24],
    ['The contract period shall be 3 years, with a further 12-month extension option.', 36]
  ];
  for (const [text, months] of cases) {
    const reading = readContractPeriod(text);
    assert.equal(reading.months, months, text);
    assert.equal(reading.ambiguous, false, text);
    assert.equal(reading.kind, 'contract', text);
  }

  // Only a warranty is stated: no contract period is invented from it, and the
  // warranty is shown as something that is not the contract period.
  const onlyWarranty = readContractPeriod('A 12-month warranty period applies to all work.');
  assert.equal(onlyWarranty.months, null);
  assert.equal(onlyWarranty.candidates.length, 1);
  assert.equal(onlyWarranty.candidates[0].kind, 'warranty');

  const draft = buildTechnicalProposalDraft({
    tender: { ...syntheticTender, rawTextExcerpt: 'A 12-month warranty period applies to all work.' },
    profile: confirmedProfile
  });
  assert.equal(draft.budget.months, null);
  assert.equal(draft.budget.otherPeriods[0].months, 12);
  assert.equal(draft.budget.otherPeriods[0].kind, 'warranty');
  assert.ok(draft.gaps.some(g => g.id === 'period' && /warranty/.test(g.what)));
  assert.match(draft.sections.find(s => s.id === 'delivery-plan')!.body, /not the contract period/);
});

test('two competing contract periods are surfaced for the bidder, not silently picked', () => {
  const text = 'The contract period is 24 months. The engagement period is 36 months.';
  const reading = readContractPeriod(text);
  assert.equal(reading.months, null, 'nothing picks one of two equal candidates');
  assert.equal(reading.ambiguous, true);
  assert.deepEqual(reading.choices.map(c => c.months), [24, 36]);
  assert.equal(findContractPeriod(text), null);

  const draft = buildTechnicalProposalDraft({
    tender: { ...syntheticTender, rawTextExcerpt: text },
    profile: confirmedProfile,
    monthsConfirmed: true,
    lines: [{ id: 'a', description: 'Monthly support', unit: '', basis: 'per_month', quantity: null, rate: 1000 }]
  });
  assert.equal(draft.budget.months, null);
  assert.equal(draft.budget.total, null);
  assert.deepEqual(draft.budget.periodChoices.map(c => c.months), [24, 36]);
  assert.match(String(draft.budget.lines[0].problem), /Choose the contract period/);
  assert.match(draft.budget.periodChoices[0].phrase, /24 months/);
  assert.ok(draft.gaps.some(g => g.id === 'period-choice' && /24 months/.test(g.what) && /36 months/.test(g.what)));
  const delivery = draft.sections.find(s => s.id === 'delivery-plan')!;
  assert.match(delivery.body, /more than one/);
  assert.match(delivery.body, /24 months/);
  assert.match(delivery.body, /36 months/);
  assert.doesNotMatch(delivery.body, /Contract period: 24 months/);

  // The same period stated twice is not a choice.
  const repeated = readContractPeriod('The contract period is 24 months. The contract period is 24 months.');
  assert.equal(repeated.ambiguous, false);
  assert.equal(repeated.months, 24);

  // A period the bidder types settles it, and the choices go away.
  const typed = buildTechnicalProposalDraft({
    tender: { ...syntheticTender, rawTextExcerpt: text },
    profile: confirmedProfile,
    months: 36
  });
  assert.equal(typed.budget.months, 36);
  assert.equal(typed.budget.periodChoices.length, 0);
});

test('no total is shown while a line is unpriced, and the subtotal says it is partial', () => {
  const partial = computeBudget({
    months: 6,
    vat: 'excluded',
    vatRate: 15,
    lines: [
      { id: 'a', description: 'Monthly support', unit: 'month', basis: 'per_month', quantity: null, rate: 2000 },
      { id: 'b', description: 'Training', unit: 'each', basis: 'once', quantity: 2, rate: null }
    ]
  });
  assert.equal(partial.subtotal, 12000);
  assert.equal(partial.subtotalPartial, true);
  assert.equal(partial.totalsComplete, false);
  assert.equal(partial.vatAmount, null, 'VAT on a partial subtotal is withheld');
  assert.equal(partial.total, null, 'an unpriced line withholds the total');
  assert.match(partial.notes.join(' '), /subtotal is partial/i);

  const complete = computeBudget({
    months: 6,
    vat: 'excluded',
    vatRate: 15,
    lines: [
      { id: 'a', description: 'Monthly support', unit: 'month', basis: 'per_month', quantity: null, rate: 2000 },
      { id: 'b', description: 'Training', unit: 'each', basis: 'once', quantity: 2, rate: 450 }
    ]
  });
  assert.equal(complete.subtotal, 12900);
  assert.equal(complete.subtotalPartial, false);
  assert.equal(complete.totalsComplete, true);
  assert.equal(complete.vatAmount, 1935);
  assert.equal(complete.total, 14835);
});

test('exports withhold the total while a line is unpriced', () => {
  const draft = buildTechnicalProposalDraft({
    tender: syntheticTender,
    profile: confirmedProfile,
    months: 36,
    vat: 'excluded',
    vatRate: 15,
    lines: [
      { id: 'a', description: 'Monthly support', unit: '', basis: 'per_month', quantity: null, rate: 1500 },
      { id: 'b', description: 'Delivery and installation', unit: '', basis: 'once', quantity: 3, rate: null }
    ]
  });
  assert.equal(draft.budget.subtotal, 54000);
  assert.equal(draft.budget.total, null);
  assert.equal(draft.budget.vatAmount, null);

  const text = buildProposalText(draft);
  assert.match(text, /Subtotal \(PARTIAL - completed lines only\): R 54 000\.00 \(1 of 2 lines priced\)/);
  assert.match(text, /Total: \[withheld - every line must have a price before a total is shown\]/);
  assert.doesNotMatch(text, /Total including VAT: R/);
  assert.doesNotMatch(text, /VAT at 15%: R/);
  assert.ok(!/R 54 000\.00[^\n]*\n[^\n]*Total including VAT/.test(text));

  const doc = buildProposalDoc(draft);
  assert.match(doc, /Subtotal \(PARTIAL - completed lines only\):/);
  assert.match(doc, /Total:<\/strong> \[withheld until every line has a price\]/);
  assert.doesNotMatch(doc, /Total:<\/strong> R /);
  assert.doesNotMatch(doc, /R 62 100\.00|R 71 415\.00/, 'no VAT or total figure is exported');
});

test('the tender reference comes from the document, and a generated one never reaches the draft', () => {
  const withText = buildTechnicalProposalDraft({
    tender: { ...syntheticTender, referenceNumber: 'RFP-ZA-10024', rawTextExcerpt: 'Tender reference: SYNTH-2026-014. Bidders must submit a price schedule.' },
    profile: confirmedProfile
  });
  assert.equal(withText.tender.reference, 'SYNTH-2026-014');
  assert.match(withText.tender.referenceSource || '', /SYNTH-2026-014/);
  assert.ok(!withText.gaps.some(g => g.id === 'reference'));

  const text = buildProposalText(withText);
  const doc = buildProposalDoc(withText);
  assert.match(text, /TENDER: SYNTH-2026-014/);
  assert.match(text, /from the tender's wording "Tender reference: SYNTH-2026-014"/);
  for (const out of [text, doc, withText.sections.map(s => s.body).join('\n')]) {
    assert.doesNotMatch(out, /RFP-ZA-10024/, 'the generated reference never reaches an export');
    assert.doesNotMatch(out, /RFP-ZA-\d+/);
  }

  // The document states no reference: the field stays empty, a gap asks for it, and
  // the record's generated-looking value is not printed anywhere.
  const none = buildTechnicalProposalDraft({
    tender: { ...syntheticTender, referenceNumber: 'RFP-ZA-10024', rawTextExcerpt: 'Bidders must submit a price schedule.' },
    profile: confirmedProfile
  });
  assert.equal(none.tender.reference, '');
  assert.ok(none.gaps.some(g => g.id === 'reference'));
  const noneText = buildProposalText(none);
  assert.match(noneText, /\[Tender reference - confirm from the tender document\]/);
  assert.doesNotMatch(noneText + buildProposalDoc(none), /RFP-ZA-/);

  // The generated shape is refused even when a caller passes it in.
  assert.equal(isPlaceholderReference('RFP-ZA-10024'), true);
  assert.equal(isPlaceholderReference('SYNTH-2026-014'), false);
  assert.equal(findTenderReference('Reference: RFP-ZA-10024').reference, null);
  assert.equal(findTenderReference('No reference is given here.').reference, null);
});

test('the document contents list does not repeat the cover and understanding sections', () => {
  const draft = buildTechnicalProposalDraft({
    tender: {
      referenceNumber: '',
      title: 'Cleaning services',
      rawTextExcerpt: 'Tender reference: SYNTH-2026-014.',
      submissionPack: {
        technical: {
          contents: ['1. Cover page', '2. Company profile and understanding of the scope', '3. Methodology and approach', '4. Pricing schedule']
        }
      }
    },
    profile: confirmedProfile
  });
  assert.deepEqual(draft.sections.slice(0, 4).map(s => s.title), [
    'Cover and bidder details',
    'Understanding of the requirement',
    'Methodology and approach',
    'Pricing schedule'
  ]);
  assert.equal(draft.sections.filter(s => /cover/i.test(s.title)).length, 1);
  assert.equal(draft.sections.filter(s => /understanding/i.test(s.title)).length, 1);
  // The tab strip never restarts its numbering.
  assert.ok(!draft.sections.some(s => /^\d+[.)]\s/.test(s.title)));
});
