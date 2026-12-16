import type { IUserProfile } from '../types/tender';

/**
 * Builds an editable technical-proposal draft from what the tender document
 * actually says plus the bidder's own confirmed profile.
 *
 * Rules this module keeps (they are asserted in test/technical-proposal.test.ts):
 * - No invented company facts. A profile field that is missing renders as a
 *   bracketed instruction and is listed as a gap.
 * - No invented narrative. Section text is a prompt to write, never a claim
 *   about experience, staff, equipment or certification.
 * - No invented prices. Budget arithmetic uses only quantities and rates the
 *   bidder typed, and the contract period only when the document states one.
 * - Nothing is submitted anywhere. The draft is text the bidder downloads.
 *
 * Client and server safe: no Node built-ins.
 */

export const PROPOSAL_DISCLAIMER =
  'DRAFT - NOT READY FOR SUBMISSION. Written from the tender text and the company details saved in your profile, ' +
  'which the app has not re-checked. It does not submit anything, and it does not prove compliance. ' +
  'Check every line against the original tender and your own records.';

export const LETTERHEAD_NOTE =
  'Your own letterhead: after downloading, paste this text into your letterhead template, or add your logo and registered address at the top. ' +
  'Uploading a letterhead or statutory documents is not available in the app yet.';

export interface ProposalTenderInput {
  referenceNumber?: string;
  title?: string;
  issuingDepartment?: string;
  closingDate?: string | Date;
  rawTextExcerpt?: string;
  submissionPack?: {
    technical?: {
      threshold?: string;
      criteria?: Array<{ name: string; points: number }>;
      requirements?: Array<{ text: string; source: string }>;
      contents?: string[];
    };
    summary?: string[];
  } | null;
}

export type ProposalSectionOrigin = 'tender_criteria' | 'tender_requirement' | 'tender_contents' | 'template';

export interface ProposalSection {
  id: string;
  title: string;
  origin: ProposalSectionOrigin;
  /** Points the tender allocates to this criterion, when it states them. */
  points?: number;
  /** The tender's own words behind this section, when the source gives them. */
  sourceText?: string;
  /** Editable starting text. Prompts in [brackets] are for the bidder to replace. */
  body: string;
  /** What is missing in this section. */
  gaps: string[];
}

export interface ProposalGap {
  id: string;
  what: string;
  where: string;
  area: 'header' | 'technical' | 'budget';
}

export type BudgetBasis = 'per_month' | 'once';
export type VatTreatment = 'excluded' | 'included' | 'not_stated';

export interface BudgetLineInput {
  id: string;
  description: string;
  unit: string;
  basis: BudgetBasis;
  /** Used when basis is 'once'. Ignored for 'per_month', where the period drives the quantity. */
  quantity: number | null;
  /** The bidder's own rate in ZAR. Never filled in by the app. */
  rate: number | null;
}

export interface BudgetLineResult extends BudgetLineInput {
  /** Quantity actually multiplied out (months for a monthly line, else the entered quantity). */
  quantityUsed: number | null;
  amount: number | null;
  complete: boolean;
  problem?: string;
}

export interface ProposalBudget {
  months: number | null;
  /** False when the period was read from the document and the bidder has not confirmed it. */
  monthsConfirmed: boolean;
  /** True when the period is read from the document and still unconfirmed: shown, never totalled. */
  monthsProvisional: boolean;
  /** The tender sentence the period came from, when the document states one. */
  monthsSource: string | null;
  vat: VatTreatment;
  /** The bidder's own VAT percentage. Null means no rate is assumed. */
  vatRate: number | null;
  lines: BudgetLineResult[];
  completeLines: number;
  incompleteLines: number;
  subtotal: number | null;
  vatAmount: number | null;
  total: number | null;
  notes: string[];
}

export interface TechnicalProposalDraft {
  tender: {
    reference: string;
    title: string;
    issuer: string;
    closing: string;
    referenceConfirmed: boolean;
  };
  bidder: {
    companyName: string;
    registrationNumber: string;
    contactEmail: string;
    contactPhone: string;
    province: string;
    bbeeLevel: number;
    bbeeType: string;
    cidbGrading: string;
  };
  letterhead: { available: false; note: string };
  sections: ProposalSection[];
  gaps: ProposalGap[];
  budget: ProposalBudget;
  disclaimer: string;
}

const PLACEHOLDER = {
  companyName: '[Registered company name - add it in your profile]',
  registrationNumber: '[CIPC registration number - add it in your profile]',
  contactEmail: '[Contact email - add it in your profile]',
  contactPhone: '[Contact phone - add it in your profile]',
  province: '[Province - add it in your profile]'
};

const clean = (v?: string | null) => (v || '').replace(/\s+/g, ' ').trim();

const slug = (v: string, fallback: string) => {
  const s = v.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return s || fallback;
};

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** ZAR amount with space thousands separators, for reading and for the exported document. */
export function money(n: number): string {
  const rounded = round2(n);
  const negative = rounded < 0;
  const [whole, cents] = Math.abs(rounded).toFixed(2).split('.');
  return `${negative ? '-' : ''}R ${whole.replace(/\B(?=(\d{3})+$)/g, ' ')}.${cents}`;
}

const MONTH_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, eighteen: 18, twenty: 20, 'twenty-four': 24, 'twenty four': 24, thirty: 30, 'thirty-six': 36, 'thirty six': 36
};

/**
 * Reads the contract period the document states, and returns the sentence it came
 * from. Returns null rather than guessing: no period is assumed.
 */
export function findContractPeriod(text?: string | null): { months: number; phrase: string } | null {
  const body = clean(text);
  if (!body) return null;
  const patterns: RegExp[] = [
    /(?:period|duration|term|contract period)\s*(?:of|is|shall be|will be|:)?\s*(\d{1,3})\s*(months?|years?)/i,
    /(\d{1,3})\s*[- ]?\s*(?:month|year)s?\s*(?:period|contract|term|duration|agreement)/i,
    /(?:period(?:\s+of)?|duration(?:\s+of)?|term(?:\s+of)?|contract(?:\s+period)?|for)\s+([a-z-]+)\s*\(\s*(\d{1,3})\s*\)\s*(months?|years?)/i,
    /(?:period|duration|term)\s*(?:of|is|:)?\s*([a-z-]+)\s*(months?|years?)/i
  ];
  for (const re of patterns) {
    const m = body.match(re);
    if (!m) continue;
    let months: number | null = null;
    const numeric = m[2] && /^\d{1,3}$/.test(m[2]) ? Number(m[2]) : /^\d{1,3}$/.test(m[1]) ? Number(m[1]) : null;
    const unit = /year/i.test(m[m.length - 1]) ? 'year' : 'month';
    if (numeric !== null) months = unit === 'year' ? numeric * 12 : numeric;
    else {
      const word = MONTH_WORDS[m[1].toLowerCase()];
      if (word) months = unit === 'year' ? word * 12 : word;
    }
    if (!months || months <= 0 || months > 120) continue;
    return { months, phrase: clean(m[0]) };
  }
  return null;
}

export function computeBudget(input: {
  months: number | null;
  monthsConfirmed?: boolean;
  vat?: VatTreatment;
  vatRate?: number | null;
  lines?: BudgetLineInput[];
}): ProposalBudget {
  const vat: VatTreatment = input.vat || 'not_stated';
  const enteredMonths = typeof input.months === 'number' && Number.isFinite(input.months) && input.months > 0 ? input.months : null;
  const monthsConfirmed = input.monthsConfirmed !== false;
  const monthsProvisional = enteredMonths !== null && !monthsConfirmed;
  // A period read from the document is not used for arithmetic until the bidder
  // confirms it. Nothing is assumed about the contract length.
  const months = monthsProvisional ? null : enteredMonths;
  const vatRate = typeof input.vatRate === 'number' && Number.isFinite(input.vatRate) && input.vatRate >= 0 && input.vatRate <= 100 ? input.vatRate : null;
  const notes: string[] = [];
  const lines: BudgetLineResult[] = (input.lines || []).map((line, index) => {
    const id = line.id || `line-${index + 1}`;
    const description = clean(line.description);
    const rate = typeof line.rate === 'number' && Number.isFinite(line.rate) && line.rate >= 0 ? line.rate : null;
    const quantity = typeof line.quantity === 'number' && Number.isFinite(line.quantity) && line.quantity > 0 ? line.quantity : null;
    let quantityUsed: number | null = null;
    let problem: string | undefined;
    if (line.basis === 'per_month') {
      quantityUsed = months;
      if (months === null) problem = monthsProvisional
        ? 'Confirm the contract period before this monthly line can be totalled.'
        : 'The contract period is not set, so this monthly line cannot be totalled.';
    } else {
      quantityUsed = quantity;
      if (quantity === null) problem = 'Enter the quantity for this line.';
    }
    if (rate === null && !problem) problem = 'Enter your rate for this line.';
    if (!description && !problem) problem = 'Describe what this line covers.';
    const amount = rate !== null && quantityUsed !== null && !problem ? round2(quantityUsed * rate) : null;
    return { ...line, id, description, quantity, rate, quantityUsed, amount, complete: amount !== null, ...(problem ? { problem } : {}) };
  });

  const completeLines = lines.filter(l => l.complete).length;
  const incompleteLines = lines.length - completeLines;
  const subtotal = completeLines > 0 ? round2(lines.reduce((sum, l) => sum + (l.amount || 0), 0)) : null;

  let vatAmount: number | null = null;
  let total: number | null = null;
  if (subtotal !== null) {
    if (vat === 'not_stated') {
      notes.push('VAT treatment is not set, so no VAT is calculated and no total is shown. Say whether your prices include or exclude VAT.');
    } else if (vatRate === null) {
      notes.push('No VAT rate is assumed. Enter the rate that applies to you, or leave VAT out if it does not.');
    } else if (vat === 'excluded') {
      vatAmount = round2(subtotal * (vatRate / 100));
      total = round2(subtotal + vatAmount);
    } else {
      vatAmount = round2(subtotal - subtotal / (1 + vatRate / 100));
      total = subtotal;
    }
  }
  if (!lines.length) notes.push('No priced lines yet. Add the quantities and rates from the tender\'s pricing schedule yourself; the app fills in no rates.');
  if (incompleteLines > 0) notes.push(incompleteLines === 1
    ? '1 line still needs information, so the subtotal covers only the completed lines.'
    : `${incompleteLines} lines still need information, so the subtotal covers only the completed lines.`);
  notes.push('These are your own quantities and rates multiplied out. This is not a price estimate or advice.');
  if (monthsProvisional) notes.push('The contract period was read from the document and is not confirmed yet, so monthly lines are not totalled.');

  return { months: enteredMonths, monthsConfirmed, monthsProvisional, monthsSource: null, vat, vatRate, lines, completeLines, incompleteLines, subtotal, vatAmount, total, notes };
}

function headerGaps(bidder: TechnicalProposalDraft['bidder'], needsCidb: boolean): ProposalGap[] {
  const gaps: ProposalGap[] = [];
  const add = (id: string, what: string, where: string) => gaps.push({ id, what, where, area: 'header' });
  if (!bidder.companyName) add('companyName', 'Registered company name', 'Profile (Company details)');
  if (!bidder.registrationNumber) add('registrationNumber', 'CIPC registration number', 'Profile (Company details)');
  if (!bidder.contactEmail) add('contactEmail', 'Contact email for the bid', 'Profile (Contact details)');
  if (!bidder.contactPhone) add('contactPhone', 'Contact phone number for the bid', 'Profile (Contact details)');
  if (!bidder.province) add('province', 'Province of your business', 'Profile (Company details)');
  if (!bidder.bbeeLevel) add('bbbeeLevel', 'B-BBEE level, if this tender scores it', 'Your certificate or sworn affidavit, then your profile');
  if (needsCidb && !bidder.cidbGrading) add('cidbGrading', 'CIDB registration and grading (this tender mentions CIDB)', 'Your CIDB registration, then your profile');
  return gaps;
}

function coverBody(draft: Pick<TechnicalProposalDraft, 'tender' | 'bidder'>): string {
  const { tender, bidder } = draft;
  return [
    'FROM THE COMPANY PROFILE SAVED IN YOUR ACCOUNT - not entered or confirmed in this draft:',
    `Bidder: ${bidder.companyName || PLACEHOLDER.companyName}`,
    `Registration number: ${bidder.registrationNumber || PLACEHOLDER.registrationNumber}`,
    `Contact: ${bidder.contactEmail || PLACEHOLDER.contactEmail} | ${bidder.contactPhone || PLACEHOLDER.contactPhone}`,
    `Province: ${bidder.province || PLACEHOLDER.province}`,
    bidder.bbeeLevel ? `B-BBEE: saved as Level ${bidder.bbeeLevel} (${bidder.bbeeType || 'type not set'}) - your certificate or affidavit is the proof, not this line.` : '',
    bidder.cidbGrading ? `CIDB: saved as grading ${bidder.cidbGrading} - attach your registration.` : '',
    '',
    'TENDER',
    `Reference: ${tender.reference}`,
    `Title: ${tender.title}`,
    `Issued by: ${tender.issuer}`,
    `Closes: ${tender.closing}`,
    '',
    '[Check every saved detail above against your own records before you send this. A profile saved earlier is not a fresh confirmation, and the app has not verified any of it.]'
  ].filter(line => line !== '').join('\n');
}

/**
 * Builds the draft. `profile` holds only details the bidder confirmed; anything
 * absent becomes a gap, never a guess.
 */
export function buildTechnicalProposalDraft(input: {
  tender: ProposalTenderInput;
  profile?: Partial<IUserProfile> | null;
  months?: number | null;
  /** False when the period came from the document and the bidder has not confirmed it. */
  monthsConfirmed?: boolean;
  vat?: VatTreatment;
  /** Bidder's own VAT percentage. There is no default: no rate is assumed. */
  vatRate?: number | null;
  lines?: BudgetLineInput[];
}): TechnicalProposalDraft {
  const { tender } = input;
  const profile = input.profile || {};
  const technical = tender.submissionPack?.technical || {};
  const criteria = (technical.criteria || []).filter(c => clean(c.name) && Number(c.points) > 0);
  const requirements = (technical.requirements || []).filter(r => clean(r.text));
  const contents = (technical.contents || []).map(clean).filter(Boolean);
  const rawText = clean(tender.rawTextExcerpt);
  const needsCidb = /\bCIDB\b/i.test(rawText) || Boolean(profile.cidbGrading);

  const bidder: TechnicalProposalDraft['bidder'] = {
    companyName: clean(profile.companyName),
    registrationNumber: clean(profile.registrationNumber),
    contactEmail: clean(profile.contactEmail),
    contactPhone: clean(profile.contactPhone),
    province: clean(profile.province),
    bbeeLevel: Number(profile.bbbeeLevel) || 0,
    bbeeType: clean(profile.bbbeeType),
    cidbGrading: clean(profile.cidbGrading)
  };

  const rawClosing = tender.closingDate ? String(tender.closingDate) : '';
  const parsedClosing = Date.parse(rawClosing);
  const closing = rawClosing
    ? (Number.isNaN(parsedClosing)
      ? rawClosing
      : new Date(parsedClosing).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }))
    : 'Confirm the closing date in the tender document';
  const tenderBlock = {
    reference: clean(tender.referenceNumber) || '[Tender reference - confirm from the tender document]',
    title: clean(tender.title) || '[Tender title - confirm from the tender document]',
    issuer: clean(tender.issuingDepartment) || '[Issuing organ of state - confirm from the tender document]',
    closing,
    referenceConfirmed: Boolean(clean(tender.referenceNumber))
  };

  const gaps: ProposalGap[] = headerGaps(bidder, needsCidb);
  const sections: ProposalSection[] = [];

  sections.push({
    id: 'cover',
    title: '1. Cover and bidder details',
    origin: 'template',
    body: coverBody({ tender: tenderBlock, bidder }),
    gaps: gaps.filter(g => g.area === 'header').map(g => g.what)
  });

  const summary = (tender.submissionPack?.summary || []).map(clean).filter(Boolean);
  sections.push({
    id: 'understanding',
    title: '2. Understanding of the requirement',
    origin: 'template',
    body: [
      '[Describe, in your own words, what this tender asks for and what the issuer needs. Work from the scope and specification sections of the tender document, not from this draft.]',
      '',
      summary.length ? 'What the document says it wants back:' : 'The document text did not give a usable summary of what it wants back.',
      ...(summary.length ? summary.map(s => `- ${s}`) : ['[Read the scope in the tender document and describe it here.]'])
    ].join('\n'),
    gaps: summary.length ? [] : ['The document text did not summarise what it wants back.']
  });

  if (criteria.length) {
    for (const criterion of criteria) {
      sections.push({
        id: slug(criterion.name, 'criterion'),
        title: `${criterion.name} (${criterion.points} points)`,
        origin: 'tender_criteria',
        points: Number(criterion.points),
        body: [
          `[Write your response to this criterion. Say what you will do, who will do it, and what you have done before that you can prove with a reference letter or completion certificate. Do not claim experience, staff, equipment or certificates you cannot support with evidence.]`,
          '',
          `The tender scores this at ${criterion.points} points.`
        ].join('\n'),
        gaps: []
      });
    }
  } else if (contents.length) {
    for (const item of contents) {
      sections.push({
        id: slug(item, 'section'),
        title: item,
        origin: 'tender_contents',
        body: '[Write this section from the tender document. The heading comes from the contents list the document itself suggests.]',
        gaps: []
      });
    }
  } else {
    sections.push({
      id: 'technical-approach',
      title: 'Technical approach',
      origin: 'template',
      body: [
        '[The document text did not state technical evaluation criteria or a technical contents list. Write your approach from the scope and specification in the tender document itself, or upload the full document so the criteria can be read.]',
        '',
        '[Say what you will do, who will do it, and what you have done before that you can prove.]'
      ].join('\n'),
      gaps: ['This tender\'s text did not state technical evaluation criteria.']
    });
    gaps.push({ id: 'no-technical-criteria', what: 'The document text did not state technical evaluation criteria', where: 'The scope and evaluation sections of the tender document', area: 'technical' });
  }

  if (requirements.length) {
    sections.push({
      id: 'stated-requirements',
      title: 'Requirements the tender states for the technical response',
      origin: 'tender_requirement',
      body: [
        '[Answer each line below. Keep the tender\'s wording next to your answer so the evaluator can match them.]',
        '',
        ...requirements.map((r, i) => `${i + 1}. "${clean(r.text)}"\n   [How you meet this, and the evidence you will attach.]`)
      ].join('\n'),
      gaps: []
    });
  }

  const fromText = findContractPeriod(rawText);
  const period = input.months && input.months > 0
    ? { months: input.months, phrase: null as string | null }
    : fromText;
  // A period the bidder typed is theirs. A period read from the document stays
  // provisional until the bidder confirms it, and is never used in arithmetic first.
  const monthsConfirmed = input.months && input.months > 0
    ? input.monthsConfirmed !== false
    : input.monthsConfirmed === true;
  const budgetProvisional = Boolean(period) && !monthsConfirmed;

  sections.push({
    id: 'delivery-plan',
    title: 'Delivery plan and programme',
    origin: 'template',
    body: [
      '[Set out the phases of the work, what happens in each, and when. Use the delivery requirements and contract period the tender states.]',
      '',
      period
        ? `Contract period: ${period.months} months${fromText?.phrase ? `, from the tender's wording "${fromText.phrase}"` : ''}${budgetProvisional ? ' - read from the document and NOT yet confirmed; confirm it before you rely on the programme.' : '.'}`
        : '[The document text did not state a contract period. Enter it from the tender document; no period is assumed here.]',
      '[No dates or milestones have been filled in for you.]'
    ].join('\n'),
    gaps: period ? (budgetProvisional ? ['Confirm the contract period read from the document.'] : []) : ['The contract period is not set.']
  });

  const budget = computeBudget({
    months: period ? period.months : null,
    monthsConfirmed,
    vat: input.vat || 'not_stated',
    vatRate: input.vatRate ?? null,
    lines: input.lines || []
  });
  // The sentence the document uses stays attached even when the bidder typed the
  // number themselves, so the screen can show where the period came from.
  budget.monthsSource = fromText?.phrase || null;

  sections.push({
    id: 'commercial',
    title: 'Commercial approach and budget',
    origin: 'template',
    body: budgetNarrative(budget),
    gaps: budgetGaps(budget).map(g => g.what)
  });

  sections.push({
    id: 'declarations',
    title: 'Forms, statutory documents and declarations',
    origin: 'template',
    body: [
      '[Use the official forms included in this tender, and attach the statutory documents it lists. The submission pack and the bid response skeleton cover those; this proposal does not replace them and is not an official form.]',
      '',
      '[Check the tender\'s own returnables list and instructions before you file.]'
    ].join('\n'),
    gaps: []
  });

  gaps.push(...budgetGaps(budget));

  return {
    tender: tenderBlock,
    bidder,
    letterhead: { available: false, note: LETTERHEAD_NOTE },
    sections,
    gaps,
    budget,
    disclaimer: PROPOSAL_DISCLAIMER
  };
}

function budgetGaps(budget: ProposalBudget): ProposalGap[] {
  const gaps: ProposalGap[] = [];
  if (budget.months === null) {
    gaps.push({ id: 'period', what: 'Contract period in months', where: 'The contract period stated in the tender document', area: 'budget' });
  } else if (budget.monthsProvisional) {
    gaps.push({ id: 'period-confirm', what: `Confirm the ${budget.months}-month contract period read from the document`, where: 'The contract period in the tender document, then confirm it here', area: 'budget' });
  }
  if (!budget.lines.length) {
    gaps.push({ id: 'no-lines', what: 'At least one priced line with your own quantity and rate', where: 'The pricing schedule in the tender document, priced by you', area: 'budget' });
  }
  for (const line of budget.lines) {
    if (line.complete) continue;
    gaps.push({
      id: `line-${line.id}`,
      what: `Line "${line.description || line.id}" is incomplete: ${line.problem || 'missing information'}`,
      where: 'Your own pricing for this line',
      area: 'budget'
    });
  }
  if (budget.vat === 'not_stated') {
    gaps.push({ id: 'vat', what: 'Whether your prices include or exclude VAT', where: 'The tender\'s pricing instructions and your VAT status', area: 'budget' });
  } else if (budget.vatRate === null) {
    gaps.push({ id: 'vat-rate', what: 'The VAT rate that applies to you', where: 'Your own VAT status and the tender\'s pricing instructions. The app assumes no rate.', area: 'budget' });
  }
  return gaps;
}

function budgetNarrative(budget: ProposalBudget): string {
  const lines: string[] = [
    'All amounts are in South African Rand (ZAR). Every quantity and rate below was entered by you; the app fills in no rates and gives no price estimate.',
    budget.months === null
      ? 'Contract period: [not stated in the document text - enter it from the tender document].'
      : budget.monthsProvisional
        ? `Contract period: ${budget.months} months, read from the tender's wording "${budget.monthsSource}" - NOT CONFIRMED, so monthly lines are not totalled.`
        : `Contract period: ${budget.months} months${budget.monthsSource ? `, from the tender's wording "${budget.monthsSource}"` : ', as you entered it'}.`,
    ''
  ];
  if (!budget.lines.length) {
    lines.push('[Add the lines from the tender\'s pricing schedule with your own quantities and rates. No line has been created for you.]');
  } else {
    lines.push('Lines:');
    for (const line of budget.lines) {
      const basis = line.basis === 'per_month'
        ? `${line.quantityUsed ?? '[months]'} months`
        : `${line.quantityUsed ?? '[quantity]'}${line.unit ? ' ' + line.unit : ''}`;
      lines.push(`- ${line.description || '[describe this line]'}: ${basis} x ${line.rate !== null ? money(line.rate) : '[your rate]'} = ${line.amount !== null ? money(line.amount) : '[not totalled]'}${line.problem ? ` (${line.problem})` : ''}`);
    }
  }
  lines.push('');
  lines.push(`Subtotal: ${budget.subtotal !== null ? money(budget.subtotal) : '[not totalled]'}${budget.incompleteLines ? ' (completed lines only)' : ''}`);
  const rateLabel = budget.vatRate !== null ? `VAT at ${budget.vatRate}%` : 'VAT';
  if (budget.vat === 'excluded') {
    lines.push(`${rateLabel}: ${budget.vatAmount !== null ? money(budget.vatAmount) : '[enter the VAT rate that applies to you]'}`);
    lines.push(`Total including VAT: ${budget.total !== null ? money(budget.total) : '[not totalled]'}`);
  } else if (budget.vat === 'included') {
    lines.push(`${rateLabel} included in the subtotal: ${budget.vatAmount !== null ? money(budget.vatAmount) : '[enter the VAT rate that applies to you]'}`);
    lines.push(`Total (VAT inclusive): ${budget.total !== null ? money(budget.total) : '[not totalled]'}`);
  } else {
    lines.push('VAT: [say whether your prices include or exclude VAT. No VAT is calculated until you do.]');
  }
  lines.push('');
  lines.push('This table is arithmetic on your own numbers. It is not a price recommendation, and it does not replace the tender\'s official pricing schedule.');
  return lines.join('\n');
}

/** Plain-text version of the draft, for pasting into a letterhead or email body. */
export function buildProposalText(draft: TechnicalProposalDraft): string {
  const head = [
    PROPOSAL_DISCLAIMER,
    '',
    `TENDER: ${draft.tender.reference} - ${draft.tender.title}`,
    `Issued by: ${draft.tender.issuer}`,
    `Closes: ${draft.tender.closing}`,
    '',
    'LETTERHEAD',
    draft.letterhead.note,
    ''
  ];
  const body = draft.sections.map(s => `${s.title.toUpperCase()}\n${s.body}\n`);
  const gaps = draft.gaps.length
    ? ['BEFORE YOU SEND THIS', ...draft.gaps.map((g, i) => `${i + 1}. ${g.what} - from ${g.where}`), '']
    : ['BEFORE YOU SEND THIS', 'No gaps recorded. Still check every line against the original tender.', ''];
  return [...head, ...body, ...gaps].join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Word-compatible document of the draft. Same content as the screen and the text export. */
export function buildProposalDoc(draft: TechnicalProposalDraft): string {
  const rows = draft.budget.lines.map(line => `
      <tr>
        <td>${escapeHtml(line.description || '[describe this line]')}</td>
        <td>${escapeHtml(line.basis === 'per_month' ? `${line.quantityUsed ?? '[months]'} months` : `${line.quantityUsed ?? '[quantity]'}${line.unit ? ' ' + line.unit : ''}`)}</td>
        <td>${escapeHtml(line.rate !== null ? money(line.rate) : '[your rate]')}</td>
        <td>${escapeHtml(line.amount !== null ? money(line.amount) : '[not totalled]')}</td>
        <td>${escapeHtml(line.problem || '')}</td>
      </tr>`).join('');
  return `<!DOCTYPE html>
<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(draft.tender.reference)} - Technical proposal draft</title>
  <style>
    body { font-family: 'Calibri', 'Segoe UI', Arial, sans-serif; line-height: 1.5; color: #1e293b; padding: 20px; }
    h1 { color: #047857; font-size: 20pt; border-bottom: 2pt solid #047857; padding-bottom: 6pt; }
    h2 { color: #0f172a; font-size: 14pt; margin-top: 18pt; }
    p, li { font-size: 11pt; white-space: pre-wrap; }
    table { width: 100%; border-collapse: collapse; margin-top: 12pt; }
    th { background-color: #047857; color: white; border: 1pt solid #cbd5e1; padding: 8pt; text-align: left; }
    td { border: 1pt solid #cbd5e1; padding: 8pt; font-size: 10pt; }
    .draft { border: 2pt solid #b45309; background: #fffbeb; padding: 10pt; font-weight: bold; color: #7c2d12; }
    .letterhead { border: 1pt dashed #94a3b8; padding: 10pt; color: #475569; font-size: 10pt; }
  </style>
</head>
<body>
  <table style="border:none; border-collapse:collapse; margin:0; width:100%"><tr><td style="border:none; padding:0">
  <h1>Technical Proposal - Draft</h1>
  </td></tr></table>
  <p class="draft">${escapeHtml(PROPOSAL_DISCLAIMER)}</p>
  <p class="letterhead">${escapeHtml(draft.letterhead.note)}</p>
  <p><strong>Tender:</strong> ${escapeHtml(draft.tender.reference)} - ${escapeHtml(draft.tender.title)}</p>
  <p><strong>Issued by:</strong> ${escapeHtml(draft.tender.issuer)}</p>
  <p><strong>Closes:</strong> ${escapeHtml(draft.tender.closing)}</p>
  <p><strong>Bidder:</strong> ${escapeHtml(draft.bidder.companyName || PLACEHOLDER.companyName)}${draft.bidder.registrationNumber ? ` (Reg: ${escapeHtml(draft.bidder.registrationNumber)})` : ''}</p>
  <hr/>
  ${draft.sections.map(s => `<h2>${escapeHtml(s.title)}</h2><p>${escapeHtml(s.body).replace(/\n/g, '<br/>')}</p>`).join('')}
  <h2>Budget table</h2>
  <table>
    <thead><tr><th>Line</th><th>Quantity</th><th>Your rate</th><th>Amount</th><th>Note</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="5">[No priced lines yet. Add your own quantities and rates.]</td></tr>'}</tbody>
  </table>
  <p><strong>Subtotal:</strong> ${escapeHtml(draft.budget.subtotal !== null ? money(draft.budget.subtotal) : '[not totalled]')}</p>
  <p><strong>VAT:</strong> ${escapeHtml(draft.budget.vat === 'not_stated'
    ? '[say whether your prices include or exclude VAT]'
    : `${draft.budget.vat === 'excluded' ? 'excluded' : 'included'}${draft.budget.vatRate !== null ? `, at the ${draft.budget.vatRate}% you entered` : ', rate not entered'}: ${draft.budget.vatAmount !== null ? money(draft.budget.vatAmount) : '[not calculated]'}`)}</p>
  <p><strong>Total:</strong> ${escapeHtml(draft.budget.total !== null ? money(draft.budget.total) : '[not totalled]')}</p>
  <h2>Before you send this</h2>
  ${draft.gaps.length
    ? `<ul>${draft.gaps.map(g => `<li>${escapeHtml(g.what)} - from ${escapeHtml(g.where)}</li>`).join('')}</ul>`
    : '<p>No gaps recorded. Still check every line against the original tender.</p>'}
  <p>${escapeHtml('This draft is not an official bidding document and does not submit anything.')}</p>
</body>
</html>`;
}
