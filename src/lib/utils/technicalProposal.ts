import type { IUserProfile } from '../types/tender';

/**
 * Builds an editable technical-proposal draft from what the tender document
 * actually says plus the bidder's own confirmed profile.
 *
 * Rules this module keeps (they are asserted in test/technical-proposal.test.ts):
 * - No invented company facts. A profile field that is missing renders as a
 *   bracketed instruction and is listed as a gap. The tender reference is read
 *   from the document's own words, never generated, and an empty one is a gap.
 * - No invented narrative. Section text is a prompt to write, never a claim
 *   about experience, staff, equipment or certification.
 * - No invented prices. Budget arithmetic uses only quantities and rates the
 *   bidder typed, and the contract period only when the document states one.
 * - The contract period is the contract, engagement or service period the document
 *   states. A warranty, maintenance, guarantee or defect-liability period is never
 *   used as the contract period, years are never read as months, and where the
 *   document states more than one period the bidder chooses instead.
 * - No total while any line is unpriced: the subtotal is labelled partial and VAT
 *   and the total are withheld until every line has a price.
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
  /** Competing contract periods the document states, for the bidder to choose between. Empty when it states one or none. */
  periodChoices: ContractPeriodCandidate[];
  /** Periods the document states that are not the contract period (warranty, maintenance, guarantee, defect liability). */
  otherPeriods: ContractPeriodCandidate[];
  /** True when at least one line is unpriced, so the subtotal covers only the completed lines. */
  subtotalPartial: boolean;
  /** True when every line has a price, so the total is a complete figure. */
  totalsComplete: boolean;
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
    /** The document sentence the reference was read from, when it states one. */
    referenceSource?: string | null;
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

const NUMBER_ONES: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9
};
const NUMBER_TEENS: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19
};
const NUMBER_TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60 };

function numberFromWords(raw: string): number | null {
  const parts = raw.toLowerCase().split(/[-\s]+/).filter(Boolean);
  if (parts.length === 1) return NUMBER_ONES[parts[0]] ?? NUMBER_TEENS[parts[0]] ?? NUMBER_TENS[parts[0]] ?? null;
  if (parts.length === 2) {
    const tens = NUMBER_TENS[parts[0]];
    const ones = NUMBER_ONES[parts[1]];
    if (tens && ones) return tens + ones;
  }
  return null;
}

/** A year is always twelve months; the unit the document uses is never dropped. */
const monthsPerUnit = (unit: string): number => (/^year/i.test(unit) ? 12 : 1);

/**
 * What the sentence around a period says the period is for. A warranty,
 * maintenance, guarantee or defect-liability period is not the contract period.
 */
export type PeriodKind = 'contract' | 'warranty' | 'maintenance' | 'guarantee' | 'defect_liability' | 'unclear';

export interface ContractPeriodCandidate {
  months: number;
  /** The words the period was read from, including the period anchor when there is one. */
  phrase: string;
  kind: PeriodKind;
  /** 3 = the document names it as the contract period, 2 = a plain period/duration/term, 1 = a bare "24-month contract". */
  strength: 1 | 2 | 3;
  /** Character offset in the cleaned text, so candidates stay in the document's order. */
  at: number;
}

export interface ContractPeriodReading {
  /** The contract period, or null when the document states none, or states more than one and nothing picks one. */
  months: number | null;
  phrase: string | null;
  kind: PeriodKind | null;
  /** Every period the document states, in document order. */
  candidates: ContractPeriodCandidate[];
  /** The contract-period candidates a bidder must choose between. Empty unless `ambiguous`. */
  choices: ContractPeriodCandidate[];
  /** True when the document states more than one contract period and nothing disambiguates it. */
  ambiguous: boolean;
}

const PERIOD_KEYWORDS: Array<{ kind: PeriodKind; re: RegExp }> = [
  { kind: 'defect_liability', re: /\b(?:defects?\s+liabilit(?:y|ies)|latent\s+defects?|defects?\s+liability\s+period)\b/gi },
  { kind: 'guarantee', re: /\bguarantee(?:d|s)?\b/gi },
  { kind: 'warranty', re: /\bwarrant(?:y|ies)\b/gi },
  { kind: 'maintenance', re: /\bmaintenance\b/gi },
  { kind: 'contract', re: /\b(?:contract|contracts|engagement|appointment|agreement|lease|concession)\b|\bservice\s+(?:period|contract|agreement|term)\b/gi }
];

/** The sentence a period sits in. Colons stay inside it, so "Duration: 24 months" keeps its anchor. */
function sentenceAround(body: string, at: number, end: number): { start: number; end: number } {
  let start = at;
  while (start > 0 && !/[.;!?\n]/.test(body[start - 1])) start--;
  let stop = end;
  while (stop < body.length && !/[.;!?\n]/.test(body[stop])) stop++;
  return { start, end: stop };
}

/** The clause a period sits in: a sentence cut at commas and joining words, so each number keeps its own anchor. */
const CLAUSE_BOUNDARY = /[,;:!?\n]|\b(?:and|but|with|plus|while|whereas|also)\b/gi;

function clauseAround(body: string, at: number, end: number, span: { start: number; end: number }): { start: number; end: number } {
  let start = span.start;
  let stop = span.end;
  CLAUSE_BOUNDARY.lastIndex = 0;
  for (let m = CLAUSE_BOUNDARY.exec(body); m; m = CLAUSE_BOUNDARY.exec(body)) {
    const boundaryStart = m.index;
    const boundaryEnd = boundaryStart + m[0].length;
    if (boundaryEnd <= at && boundaryStart > start) start = boundaryEnd;
    if (boundaryStart >= end && boundaryEnd <= stop) { stop = boundaryStart; break; }
  }
  return { start, end: stop };
}

/** The closest period keyword in the sentence wins, so "12-month warranty" is a warranty even beside the word contract. */
function classifyPeriod(body: string, at: number, end: number): PeriodKind {
  const span = sentenceAround(body, at, end);
  // Look inside the number's own clause first: in "the maintenance period is 6 months
  // and the service period is 36 months" each number belongs to the anchor beside it.
  const clause = clauseAround(body, at, end, span);
  return classifyIn(body, clause.start, clause.end, at, end)
    || classifyIn(body, span.start, span.end, at, end)
    || 'unclear';
}

function classifyIn(body: string, from: number, to: number, at: number, end: number): PeriodKind | null {
  const window = body.slice(from, to);
  let best: { kind: PeriodKind; distance: number } | null = null;
  for (const { kind, re } of PERIOD_KEYWORDS) {
    re.lastIndex = 0;
    for (let m = re.exec(window); m; m = re.exec(window)) {
      const keywordStart = from + m.index;
      const keywordEnd = keywordStart + m[0].length;
      const distance = keywordEnd <= at ? at - keywordEnd : keywordStart >= end ? keywordStart - end : 0;
      if (!best || distance < best.distance) best = { kind, distance };
    }
  }
  return best ? best.kind : null;
}

/** The period anchor in front of the number, kept with the number so the quote reads on its own. */
function periodPhrase(body: string, at: number, end: number): string {
  const from = Math.max(0, at - 80);
  const before = body.slice(from, at);
  const anchor = /(?:the\s+)?(?:(?:contract|engagement|appointment|agreement|service|support|maintenance|warranty|guarantee|defect|liability)\s+){0,2}(?:period|duration|term|tenure)\b[^.;\n]{0,20}$/i.exec(before);
  return clean(body.slice(anchor ? from + anchor.index : at, end));
}

/** How clearly the sentence says this is the contract period. */
function periodStrength(before: string): 1 | 2 | 3 {
  const tail = before.slice(-60);
  if (/(?:contract|agreement|engagement|appointment|lease)(?:'s)?\s+(?:period|term|duration|tenure)\b[^.;\n]{0,25}$/i.test(tail)) return 3;
  if (/(?:period|term|duration|tenure)\s+of\s+(?:the\s+)?(?:contract|agreement|engagement|appointment|lease)\b[^.;\n]{0,25}$/i.test(tail)) return 3;
  if (/(?:period|term|duration|tenure)\b[^.;\n]{0,25}$/i.test(tail)) return 2;
  return 1;
}

/** "10 years of experience" and "within 12 months" are not contract periods. */
const NOT_A_PERIOD_AFTER = /^\s*'?\s*(?:of\s+)?(?:relevant\s+|proven\s+|demonstrable\s+|similar\s+)?(?:experience|existence|establishment|trading|business|operation|operating|track\s+record|registration|age|old)\b/i;
const NOT_A_PERIOD_BEFORE = /(?:\bwithin|\bafter|\bbefore|\bevery|\beach|\bper|\bunder|\bover|\bat least|\bminimum of|\bmore than|\bless than)\s*$/i;

interface RawPeriod { at: number; end: number; months: number }

function rawPeriods(body: string): RawPeriod[] {
  const found: RawPeriod[] = [];
  const add = (at: number, end: number, months: number) => {
    if (!months || months <= 0 || months > 120) return;
    if (found.some(p => at < p.end && end > p.at)) return;
    if (NOT_A_PERIOD_AFTER.test(body.slice(end, end + 40))) return;
    if (NOT_A_PERIOD_BEFORE.test(body.slice(Math.max(0, at - 30), at))) return;
    found.push({ at, end, months });
  };

  const parenthetical = /\b([a-z]+(?:[-\s][a-z]+)?)\s*\(\s*(\d{1,3})\s*\)\s*(months?|years?)\b/gi;
  for (let m = parenthetical.exec(body); m; m = parenthetical.exec(body)) {
    add(m.index, m.index + m[0].length, Number(m[2]) * monthsPerUnit(m[3]));
  }
  const numeric = /\b(\d{1,3})\s*[-\s]?\s*(months?|years?)\b/gi;
  for (let m = numeric.exec(body); m; m = numeric.exec(body)) {
    add(m.index, m.index + m[0].length, Number(m[1]) * monthsPerUnit(m[2]));
  }
  const words = /\b([a-z]+(?:[-\s][a-z]+)?)\s*(?:-\s*|\s)(months?|years?)\b/gi;
  for (let m = words.exec(body); m; m = words.exec(body)) {
    const n = numberFromWords(m[1]);
    if (n) { add(m.index, m.index + m[0].length, n * monthsPerUnit(m[2])); continue; }
    // "for two years" starts at "for": retry from the next word so the number is read.
    words.lastIndex = m.index + 1;
  }
  return found.sort((a, b) => a.at - b.at);
}

/**
 * Reads every period the document states, says what each one is for, and picks the
 * contract period only when the document leaves one answer. A warranty, maintenance,
 * guarantee or defect-liability period is never used as the contract period, and
 * where two contract periods compete the bidder is given the choice instead.
 */
export function readContractPeriod(text?: string | null): ContractPeriodReading {
  const empty: ContractPeriodReading = { months: null, phrase: null, kind: null, candidates: [], choices: [], ambiguous: false };
  const body = clean(text);
  if (!body) return empty;

  const candidates: ContractPeriodCandidate[] = rawPeriods(body).map(p => ({
    months: p.months,
    phrase: periodPhrase(body, p.at, p.end),
    kind: classifyPeriod(body, p.at, p.end),
    strength: periodStrength(body.slice(0, p.at)),
    at: p.at
  }));

  const usable = candidates.filter(c => c.kind === 'contract' || c.kind === 'unclear');
  if (!usable.length) return { ...empty, candidates };
  const bestKind: PeriodKind = usable.some(c => c.kind === 'contract') ? 'contract' : 'unclear';
  const sameKind = usable.filter(c => c.kind === bestKind);
  const topStrength = Math.max(...sameKind.map(c => c.strength));
  const top = sameKind.filter(c => c.strength === topStrength);
  const distinct = Array.from(new Set(top.map(c => c.months)));
  if (distinct.length > 1) return { months: null, phrase: null, kind: null, candidates, choices: top, ambiguous: true };
  return { months: top[0].months, phrase: top[0].phrase, kind: top[0].kind, candidates, choices: [], ambiguous: false };
}

/**
 * The contract period the document states, when it states one. Returns null rather
 * than guessing: no period is assumed, and competing periods are left to the bidder.
 */
export function findContractPeriod(text?: string | null): { months: number; phrase: string } | null {
  const reading = readContractPeriod(text);
  return reading.months === null ? null : { months: reading.months, phrase: reading.phrase || '' };
}

/** Shapes the app itself used to generate when a bidder left the reference blank. */
const GENERATED_REFERENCE = /^RFP-ZA-\d{3,8}$/i;
const EMPTY_REFERENCE_WORDS = /^(?:tbc|tba|tbd|n\/?a|none|unknown|untitled|reference)$/i;

/** True for a reference this app generated or a document placeholder, never a real tender reference. */
export function isPlaceholderReference(value?: string | null): boolean {
  const v = clean(value);
  if (!v) return false;
  return GENERATED_REFERENCE.test(v) || EMPTY_REFERENCE_WORDS.test(v);
}

export interface TenderReferenceReading {
  /** The reference the document states, or null when it states none. */
  reference: string | null;
  /** The sentence the reference was read from. */
  phrase: string | null;
}

/**
 * Reads the tender reference from the document's own words, and returns the
 * sentence it came from. A generated or placeholder-shaped value is never
 * returned: the draft shows the bidder a gap instead.
 */
export function findTenderReference(text?: string | null): TenderReferenceReading {
  const body = clean(text);
  if (!body) return { reference: null, phrase: null };
  const patterns = [
    /(?:tender|bid|rfp|quotation|contract|proposal)\s*(?:reference|ref|number|no\.?)\s*(?:number|no\.?)?\s*(?:is|of|:|#)?\s*([A-Za-z0-9][A-Za-z0-9\/._-]{2,30})/i,
    /(?:reference|ref)\s*(?:number|no\.?)?\s*(?:is|:|#)?\s*([A-Za-z0-9][A-Za-z0-9\/._-]{2,30})/i
  ];
  for (const re of patterns) {
    const m = body.match(re);
    if (!m) continue;
    const candidate = m[1].replace(/[.,;:]+$/, '');
    if (!/\d/.test(candidate) || isPlaceholderReference(candidate)) continue;
    // Quote the sentence around the reference itself, not the token plus its full stop.
    const tokenStart = body.indexOf(candidate, m.index || 0);
    const at = tokenStart >= 0 ? tokenStart : m.index || 0;
    const span = sentenceAround(body, at, at + candidate.length);
    return { reference: candidate, phrase: clean(body.slice(span.start, span.end)) };
  }
  return { reference: null, phrase: null };
}

export function computeBudget(input: {
  months: number | null;
  monthsConfirmed?: boolean;
  vat?: VatTreatment;
  vatRate?: number | null;
  lines?: BudgetLineInput[];
  periodChoices?: ContractPeriodCandidate[];
  otherPeriods?: ContractPeriodCandidate[];
}): ProposalBudget {
  const vat: VatTreatment = input.vat || 'not_stated';
  const enteredMonths = typeof input.months === 'number' && Number.isFinite(input.months) && input.months > 0 ? input.months : null;
  const monthsConfirmed = input.monthsConfirmed !== false;
  const monthsProvisional = enteredMonths !== null && !monthsConfirmed;
  // A period read from the document is not used for arithmetic until the bidder
  // confirms it. Nothing is assumed about the contract length.
  const months = monthsProvisional ? null : enteredMonths;
  const vatRate = typeof input.vatRate === 'number' && Number.isFinite(input.vatRate) && input.vatRate >= 0 && input.vatRate <= 100 ? input.vatRate : null;
  const periodChoices = input.periodChoices || [];
  const otherPeriods = input.otherPeriods || [];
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
        : periodChoices.length
          ? 'Choose the contract period from the ones the document states before this monthly line can be totalled.'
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
  const allLinesPriced = lines.length > 0 && incompleteLines === 0;
  const subtotal = completeLines > 0 ? round2(lines.reduce((sum, l) => sum + (l.amount || 0), 0)) : null;
  const subtotalPartial = subtotal !== null && incompleteLines > 0;

  let vatAmount: number | null = null;
  let total: number | null = null;
  // VAT and the total are withheld while any line is unpriced: a total over part of
  // the schedule reads as the bid price and understates it.
  if (subtotal !== null && allLinesPriced) {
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
  if (subtotalPartial) notes.push(`The subtotal is partial: ${completeLines} of ${lines.length} lines are priced. VAT and the total stay withheld until every line has a price.`);
  notes.push('These are your own quantities and rates multiplied out. This is not a price estimate or advice.');
  if (monthsProvisional) notes.push('The contract period was read from the document and is not confirmed yet, so monthly lines are not totalled.');
  if (periodChoices.length) notes.push(`The document states more than one contract period (${periodChoices.map(c => `${c.months} months`).join(', ')}). Choose one before monthly lines can be totalled.`);
  if (otherPeriods.length) notes.push(`The document also states ${otherPeriods.map(c => `a ${c.months}-month ${c.kind.replace('_', ' ')} period`).join(', ')}, which is not the contract period and is not used here.`);

  return {
    months: enteredMonths,
    monthsConfirmed,
    monthsProvisional,
    monthsSource: null,
    vat,
    vatRate,
    lines,
    completeLines,
    incompleteLines,
    periodChoices,
    otherPeriods,
    subtotalPartial,
    totalsComplete: allLinesPriced,
    subtotal,
    vatAmount,
    total,
    notes
  };
}

function headerGaps(bidder: TechnicalProposalDraft['bidder'], needsCidb: boolean, hasReference: boolean): ProposalGap[] {
  const gaps: ProposalGap[] = [];
  const add = (id: string, what: string, where: string) => gaps.push({ id, what, where, area: 'header' });
  if (!bidder.companyName) add('companyName', 'Registered company name', 'Profile (Company details)');
  if (!bidder.registrationNumber) add('registrationNumber', 'CIPC registration number', 'Profile (Company details)');
  if (!bidder.contactEmail) add('contactEmail', 'Contact email for the bid', 'Profile (Contact details)');
  if (!bidder.contactPhone) add('contactPhone', 'Contact phone number for the bid', 'Profile (Contact details)');
  if (!bidder.province) add('province', 'Province of your business', 'Profile (Company details)');
  if (!hasReference) add('reference', 'Tender reference number (the document text did not state one)', 'The tender reference in the document, then confirm it here');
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
    `Reference: ${tender.reference || '[Tender reference - confirm from the tender document]'}${tender.referenceSource ? ` - from the tender's wording "${tender.referenceSource}"` : ''}`,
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
  // The document's contents list often opens with the cover page and a company
  // profile, which this draft already has: those are not added twice, and the
  // document's own list numbers are stripped so the tab strip never restarts at 1.
  const stripListNumber = (t: string) => t.replace(/^\s*(?:\d{1,2}\s*[.)]|[-\u2022*])\s*/, '').trim();
  const TEMPLATE_TOPICS = [/^cover\b/i, /company\s+profile/i, /understanding\b/i];
  const contentsSections = contents
    .map(stripListNumber)
    .filter(Boolean)
    .filter(item => !TEMPLATE_TOPICS.some(re => re.test(item)));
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
  // The reference is read from the document's own words, never generated and never
  // taken from a placeholder. When the document states none the field stays empty and
  // a gap asks the bidder for it.
  const referenceReading = findTenderReference(rawText);
  const tenderBlock = {
    reference: referenceReading.reference || '',
    referenceSource: referenceReading.phrase || null,
    title: clean(tender.title) || '[Tender title - confirm from the tender document]',
    issuer: clean(tender.issuingDepartment) || '[Issuing organ of state - confirm from the tender document]',
    closing,
    referenceConfirmed: Boolean(referenceReading.reference)
  };

  const gaps: ProposalGap[] = headerGaps(bidder, needsCidb, Boolean(tenderBlock.reference));
  const sections: ProposalSection[] = [];

  sections.push({
    id: 'cover',
    title: 'Cover and bidder details',
    origin: 'template',
    body: coverBody({ tender: tenderBlock, bidder }),
    gaps: gaps.filter(g => g.area === 'header').map(g => g.what)
  });

  const summary = (tender.submissionPack?.summary || []).map(clean).filter(Boolean);
  sections.push({
    id: 'understanding',
    title: 'Understanding of the requirement',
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
  } else if (contentsSections.length) {
    for (const item of contentsSections) {
      sections.push({
        id: slug(item, 'section'),
        title: item,
        origin: 'tender_contents',
        body: '[Write this section from the tender document. The heading comes from the contents list the document itself suggests.]',
        gaps: []
      });
    }
  } else if (!contents.length) {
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

  const reading = readContractPeriod(rawText);
  const typedMonths = input.months && input.months > 0 ? input.months : null;
  const period = typedMonths ? { months: typedMonths } : reading.months !== null ? { months: reading.months } : null;
  // A period the bidder typed is theirs. A period read from the document stays
  // provisional until the bidder confirms it, and is never used in arithmetic first.
  const monthsConfirmed = typedMonths ? input.monthsConfirmed !== false : input.monthsConfirmed === true;
  const budgetProvisional = Boolean(period) && !monthsConfirmed;
  // Warranty, maintenance, guarantee and defect-liability periods are quoted so the
  // bidder can see them, but they are never offered as the contract period.
  const otherPeriods = reading.candidates.filter(c => c.kind !== 'contract' && c.kind !== 'unclear');
  const periodLine = period
    ? `Contract period: ${period.months} months${reading.phrase ? `, from the tender's wording "${reading.phrase}"` : ''}${budgetProvisional ? ' - read from the document and NOT yet confirmed; confirm it before you rely on the programme.' : '.'}`
    : reading.ambiguous
      ? `Contract period: the document states more than one and does not say which is the contract period - ${reading.choices.map(c => `${c.months} months ("${c.phrase}")`).join('; ')}. Choose one before you rely on the programme.`
      : otherPeriods.length
        ? `Contract period: [the document text states only ${otherPeriods.map(c => `a ${c.months}-month ${c.kind.replace('_', ' ')} period ("${c.phrase}")`).join(' and ')}, which is not the contract period. Enter the contract period from the tender document.]`
        : '[The document text did not state a contract period. Enter it from the tender document; no period is assumed here.]';

  sections.push({
    id: 'delivery-plan',
    title: 'Delivery plan and programme',
    origin: 'template',
    body: [
      '[Set out the phases of the work, what happens in each, and when. Use the delivery requirements and contract period the tender states.]',
      '',
      periodLine,
      '[No dates or milestones have been filled in for you.]'
    ].join('\n'),
    gaps: period
      ? (budgetProvisional ? ['Confirm the contract period read from the document.'] : [])
      : reading.ambiguous
        ? ['The document states more than one contract period; choose the one the tender means.']
        : otherPeriods.length
          ? ['The document states only a warranty, maintenance, guarantee or defect-liability period; enter the contract period.']
          : ['The contract period is not set.']
  });

  const budget = computeBudget({
    months: period ? period.months : null,
    monthsConfirmed,
    vat: input.vat || 'not_stated',
    vatRate: input.vatRate ?? null,
    lines: input.lines || [],
    periodChoices: typedMonths ? [] : reading.ambiguous ? reading.choices : [],
    otherPeriods
  });
  // The sentence the document uses stays attached even when the bidder typed the
  // number themselves, so the screen can show where the period came from.
  budget.monthsSource = reading.phrase || null;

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
    if (budget.periodChoices.length) {
      gaps.push({
        id: 'period-choice',
        what: `Choose the contract period: the document states ${budget.periodChoices.map(c => `${c.months} months ("${c.phrase}")`).join(' and ')}`,
        where: 'The contract period in the tender document, then enter or pick it here',
        area: 'budget'
      });
    } else if (budget.otherPeriods.length) {
      gaps.push({
        id: 'period',
        what: `Contract period in months (the document states only ${budget.otherPeriods.map(c => `a ${c.months}-month ${c.kind.replace('_', ' ')} period`).join(' and ')}, which is not the contract period)`,
        where: 'The contract period stated in the tender document',
        area: 'budget'
      });
    } else {
      gaps.push({ id: 'period', what: 'Contract period in months', where: 'The contract period stated in the tender document', area: 'budget' });
    }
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
  lines.push(`Subtotal${budget.subtotalPartial ? ' (PARTIAL - completed lines only)' : ''}: ${budget.subtotal !== null ? money(budget.subtotal) : '[not totalled]'}${budget.subtotalPartial ? ` (${budget.completeLines} of ${budget.lines.length} lines priced)` : ''}`);
  const rateLabel = budget.vatRate !== null ? `VAT at ${budget.vatRate}%` : 'VAT';
  if (!budget.totalsComplete) {
    // Nothing here may read as the bid price while a line is unpriced.
    lines.push('VAT: [withheld - every line must have a price first]');
    lines.push('Total: [withheld - every line must have a price before a total is shown]');
  } else if (budget.vat === 'excluded') {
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
    `TENDER: ${draft.tender.reference || '[Tender reference - confirm from the tender document]'} - ${draft.tender.title}`,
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
  <p><strong>Tender:</strong> ${escapeHtml(draft.tender.reference || '[Tender reference - confirm from the tender document]')} - ${escapeHtml(draft.tender.title)}</p>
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
  <p><strong>Subtotal${draft.budget.subtotalPartial ? ' (PARTIAL - completed lines only)' : ''}:</strong> ${escapeHtml(draft.budget.subtotal !== null ? money(draft.budget.subtotal) : '[not totalled]')}</p>
  <p><strong>VAT:</strong> ${escapeHtml(!draft.budget.totalsComplete
    ? '[withheld until every line has a price]'
    : draft.budget.vat === 'not_stated'
      ? '[say whether your prices include or exclude VAT]'
      : `${draft.budget.vat === 'excluded' ? 'excluded' : 'included'}${draft.budget.vatRate !== null ? `, at the ${draft.budget.vatRate}% you entered` : ', rate not entered'}: ${draft.budget.vatAmount !== null ? money(draft.budget.vatAmount) : '[not calculated]'}`)}</p>
  <p><strong>Total:</strong> ${escapeHtml(draft.budget.total !== null
    ? money(draft.budget.total)
    : !draft.budget.totalsComplete && draft.budget.lines.length
      ? '[withheld until every line has a price]'
      : '[not totalled]')}</p>
  <h2>Before you send this</h2>
  ${draft.gaps.length
    ? `<ul>${draft.gaps.map(g => `<li>${escapeHtml(g.what)} - from ${escapeHtml(g.where)}</li>`).join('')}</ul>`
    : '<p>No gaps recorded. Still check every line against the original tender.</p>'}
  <p>${escapeHtml('This draft is not an official bidding document and does not submit anything.')}</p>
</body>
</html>`;
}
