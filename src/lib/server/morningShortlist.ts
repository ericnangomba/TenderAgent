/**
 * Morning shortlist ("Nightlist" v1): rank the current tender feed against a
 * tenant's saved company profile.
 *
 * Pure functions over plain records - no I/O, no clock reads of its own (the
 * caller passes `now`), so the exact ranking is unit-testable. The overnight
 * metaphor is compute-on-open in v1: the route calls this with the latest
 * feed each time the user opens Discovery, so the shortlist always reflects
 * tenders synced the night before.
 *
 * Every gap is phrased as evidence - what the tender asks for vs what the
 * profile has on file - never as a bare score.
 */

import { cidbGradingLogic, cidbTokens } from '../utils/cidbGradeText';

export interface ShortlistTender {
  title?: string;
  referenceNumber?: string;
  issuingDepartment?: string;
  closingDate?: string | Date;
  province?: string;
  category?: string;
  cidbGradingRequired?: string;
  estimatedBudget?: string;
  /** Set when the source record is a cancellation, regret, award or bidder list: never an opportunity. */
  noticeType?: string | null;
  requirementsReviewRequired?: boolean;
  complianceReliability?: import('../utils/complianceReliability').ComplianceReliability;
  extractedComplianceChecklist?: {
    csdRequired?: boolean;
    sarsPinRequired?: boolean;
    bbbeeRequired?: boolean;
    coidaRequired?: boolean;
    /** A compulsory briefing or site meeting: a person has to confirm attendance. */
    compulsoryBriefing?: boolean;
    /** A 30% subcontracting condition: a person has to confirm it can be met. */
    subcontracting30Percent?: boolean;
    additionalDocuments?: string[];
  };
}

export interface ShortlistProfile {
  csdNumber?: string;
  taxComplianceStatusPin?: string;
  /** True when a saved PIN exists but cannot be decrypted right now: the
   *  tenant DID save one, but its validity and contents remain unverified. */
  taxComplianceStatusPinUnavailable?: boolean;
  bbbeeLevel?: number;
  coidaGoodStandingValid?: boolean;
  cidbGrading?: string;
  province?: string;
}

/**
 * 'unchecked': the feed does not carry this tender's requirements, so no verdict is claimed.
 *
 * The enum is kept as it was on purpose: a manual review is an added flag
 * (`manualReview` + `review`), not a new value, so an older page reading this
 * API still renders a plain amber "Close" instead of crashing on a value it
 * does not know, and never shows green.
 */
export type ShortlistVerdict = 'ready' | 'close' | 'unchecked' | 'gaps';

export interface ShortlistItem {
  title: string;
  referenceNumber: string;
  issuingDepartment: string;
  province: string;
  category: string;
  closingDate: string | null;
  daysToClose: number;
  estimatedBudget: string;
  verdict: ShortlistVerdict;
  /** 0..1 share of applicable requirements met, after the province tweak. */
  score: number;
  metCount: number;
  gapCount: number;
  /** Evidence strings for every unmet requirement. */
  gaps: string[];
  /** Evidence strings for met requirements, so the list shows WHY it matched. */
  met: string[];
  /** What only a person can settle before this tender is really ready. Never
   *  empty on a green result: a known unresolved mandatory check suppresses it. */
  review: string[];
  /** True when every check the profile can settle is met, but something only a
   *  person can settle is open. The result is never green when this is true. */
  manualReview: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** South Africa has no daylight saving: SAST is UTC+2 all year. */
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parseClosingDate(value: string | Date | undefined): Date | null {
  if (!value) return null;
  if (typeof value === 'string' && DATE_ONLY.test(value.trim())) {
    // A bare date means the closing day in South Africa, not midnight UTC:
    // the tender stays open until that day ends in SAST.
    const d = new Date(`${value.trim()}T23:59:59.999+02:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Whole SAST calendar days from one instant to another; 0 means the same day. */
function sastDayNumber(d: Date): number {
  return Math.floor((d.getTime() + SAST_OFFSET_MS) / DAY_MS);
}

/**
 * CIDB classes of works (cidb Register of Contractors): CE civil engineering,
 * GB general building, EE electrical engineering, ME mechanical engineering,
 * EB/EP electrical building and infrastructure, and the specialist SA-SQ
 * classes. Each class is its own register.
 */

export interface CidbGrading {
  /** 1 to 9. Nine is the highest grade and carries the highest tender value limit. */
  grade: number;
  /** Two-letter class of works, e.g. 'CE' or 'GB'. */
  className: string;
  /** Potentially emerging status, e.g. '6GBPE'. */
  pe: boolean;
}

/** Every CIDB grading in a string: '7CE (or 6CE PE)' -> 7CE, and 6CE with PE. */
export function parseCidbGradings(value: string | undefined): CidbGrading[] {
  if (!value) return [];
  const out: CidbGrading[] = [];
  for (const m of cidbTokens(value)) {
    out.push({ grade: Number(m[1]), className: m[2].toUpperCase(), pe: /PE$/i.test(m[0]) });
  }
  return out;
}

function meetsGrade(held: CidbGrading, required: CidbGrading): boolean {
  if (required.pe) {
    // The tender named the PE route ("6CE PE"): a PE contractor at that grade
    // or one grade below it qualifies. A contractor without PE status does not
    // ride the uplift, and a non-PE grade below the bar does not clear it.
    return held.pe && held.grade + 1 >= required.grade;
  }
  return held.grade >= required.grade;
}

/**
 * True when the profile clears the requirement ONLY through the PE uplift - it
 * does not hold the grade the tender names, but one grade below it with PE
 * status. That reading of the PE route is ours, not the tender's own words, so
 * the shortlist asks a person to confirm it instead of presenting it as met.
 */
function clearsOnlyOnPeUplift(need: CidbGrading[], have: CidbGrading[]): boolean {
  const holdsNamedGrade = need.some(req => have.some(h => h.className === req.className
    && h.grade >= req.grade && (!req.pe || h.pe)));
  if (holdsNamedGrade) return false;
  return need.some(req => req.pe && have.some(h => h.className === req.className
    && h.pe && h.grade < req.grade && h.grade + 1 >= req.grade));
}

/**
 * Does the profile's grading clear the tender's CIDB requirement?
 *
 * The rules are cidb's own (Register of Contractors, cidb.org.za):
 *  - the class of works must be the same. CE, GB and the specialist classes
 *    are separate registers, and the CID Regulations bar awarding work outside
 *    a contractor's registered class, so a 9GB never clears a 7CE tender;
 *  - grade 9 is the highest, and a tender for a grade accepts that grade "or
 *    higher", so an 8CE clears a 7CE requirement;
 *  - a tender naming the PE route ("7CE or 6CE PE") also accepts a PE
 *    contractor one grade below.
 */
export function cidbQualifies(required: string | undefined, held: string | undefined): boolean {
  const need = parseCidbGradings(required);
  if (need.length === 0) return !required?.trim(); // unreadable grading is not a pass
  const have = parseCidbGradings(held);
  if (have.length === 0) return false;
  const logic = cidbGradingLogic(required!);
  if (logic === 'review') return false;
  const matches = (req: CidbGrading) => have.some(h => h.className === req.className && meetsGrade(h, req));
  return logic === 'all' ? need.every(matches) : need.some(matches);
}

/** Why the held grading does not clear the requirement, in plain words. */
function cidbGap(required: string, held: string): string {
  const need = parseCidbGradings(required);
  const have = parseCidbGradings(held);
  if (have.length === 0) {
    return `Tender requires CIDB ${required}; "${held}" is not a readable CIDB grading (one digit and two letters, e.g. 6CE).`;
  }
  if (cidbGradingLogic(required) === 'all') {
    const missing = need.filter(req => !have.some(h => h.className === req.className && meetsGrade(h, req)));
    return `Tender requires every listed CIDB grading; profile still needs ${missing.map(req => req.grade + req.className).join(', ')}.`;
  }
  const sameClass = need.some(r => have.some(h => h.className === r.className));
  if (!sameClass) {
    return `Tender requires CIDB ${required}; profile holds ${held} - a different class of works, and each CIDB class is its own register.`;
  }
  return `Tender requires CIDB ${required}; profile holds ${held} - below the grade the tender asks for.`;
}

export function rankTenderAgainstProfile(
  tender: ShortlistTender,
  profile: ShortlistProfile,
  now: Date
): ShortlistItem | null {
  // A notice is not an opportunity: a buyer cancelling, awarding or listing
  // bidders on a tender must never appear as something to bid on, whatever its
  // closing date says. It stays visible in Discovery, marked, for reference.
  if (tender.noticeType) return null;
  const closing = parseClosingDate(tender.closingDate);
  if (!closing) return null;
  // Off the shortlist at the closing moment itself, not at the end of that day.
  if (closing.getTime() <= now.getTime()) return null;
  const daysToClose = Math.max(0, sastDayNumber(closing) - sastDayNumber(now));

  const checklist = tender.extractedComplianceChecklist || {};
  const requirementsKnown = Boolean(tender.complianceReliability||Object.entries(checklist).some(([k,v])=>k==='additionalDocuments'?Array.isArray(v)&&v.length>0:v===true));
  const met: string[] = [];
  const gaps: string[] = [];
  const review: string[] = [];
  let applicable = 0;

  const check = (required: boolean | undefined, ok: boolean, metText: string, gapText: string) => {
    if (!required) return;
    applicable += 1;
    if (ok) met.push(metText); else gaps.push(gapText);
  };

  const hasCsd = Boolean((profile.csdNumber || '').trim());
  check(
    checklist.csdRequired,
    hasCsd,
    'CSD registration on file.',
    'Tender requires CSD registration; profile has no CSD number on file.'
  );

  const hasSarsPin = Boolean((profile.taxComplianceStatusPin || '').trim());
  if(checklist.sarsPinRequired&&profile.taxComplianceStatusPinUnavailable&&!hasSarsPin){applicable+=1;review.push('A SARS PIN was saved but cannot currently be read or verified. Confirm the PIN and tax status before bidding.');}
  else check(
    checklist.sarsPinRequired,
    hasSarsPin,
    'SARS Tax Compliance Status PIN on file.',
    'Tender requires a SARS Tax Compliance Status PIN; profile has none on file.'
  );

  const hasBbbee = typeof profile.bbbeeLevel === 'number' && profile.bbbeeLevel >= 1 && profile.bbbeeLevel <= 8;
  check(
    checklist.bbbeeRequired,
    hasBbbee,
    `B-BBEE level ${profile.bbbeeLevel} on file.`,
    'Tender requires a B-BBEE level; profile has none on file.'
  );

  check(
    checklist.coidaRequired,
    Boolean(profile.coidaGoodStandingValid),
    'COIDA letter of good standing marked valid.',
    'Tender requires COIDA good standing; profile does not have it marked valid.'
  );

  // A compulsory briefing is a condition of a valid bid and it cannot be met
  // from a profile: it is a place and a time. Until someone confirms they can
  // attend, the tender is not ready however well the profile matches.
  if (checklist.compulsoryBriefing === true) {
    review.push('Tender requires a compulsory briefing: confirm you can attend before you bid.');
  }
  // Same for a subcontracting condition: the profile can hold every document
  // and still not be able to meet it.
  if (checklist.subcontracting30Percent === true) {
    review.push('Tender requires 30% subcontracting to designated groups: confirm you can meet it.');
  }

  if (tender.cidbGradingRequired) {
    applicable += 1;
    const held = (profile.cidbGrading || '').trim();
    const need = parseCidbGradings(tender.cidbGradingRequired);
    const have = parseCidbGradings(held);
    if (need.length === 0) {
      // A stated grading we cannot read is NOT "no requirement": it must never
      // pass. Nothing here claims it is met; a person has to read the document.
      review.push(`The tender states a CIDB grading ("${tender.cidbGradingRequired}") that is not a readable class and grade: check the tender document.`);
    } else if (cidbGradingLogic(tender.cidbGradingRequired) === 'review') {
      review.push('CIDB: Check the official tender pack to confirm which grades are mandatory together and which are alternatives.');
    } else if (cidbQualifies(tender.cidbGradingRequired, held)) {
      if (clearsOnlyOnPeUplift(need, have)) {
        // State the two gradings and leave the decision open. The app does not
        // assert that one grade below is accepted: only the tender and CIDB can
        // say that, so this never claims the requirement is met.
        review.push(`You hold CIDB ${held} and the tender names ${tender.cidbGradingRequired}. This app does not decide whether that qualifies: verify the tender's own wording and current CIDB guidance.`);
      } else {
        met.push(`Declared CIDB grading ${held} matches the grade/class evidence ${tender.cidbGradingRequired}; verify the current registration.`);
      }
    } else if (held) {
      gaps.push(cidbGap(tender.cidbGradingRequired, held));
    } else {
      gaps.push(`Tender requires CIDB ${tender.cidbGradingRequired}; profile has no CIDB grading on file.`);
    }
  }

  if(checklist.csdRequired&&hasCsd)review.push('CSD number on file is not independent proof of current registration.');
  if(checklist.sarsPinRequired&&hasSarsPin)review.push('A saved SARS PIN is not verification of current tax compliance.');
  if(checklist.bbbeeRequired&&hasBbbee)review.push('Saved B-BBEE level is not verified proof of the tender condition or points claim.');
  if(checklist.coidaRequired&&profile.coidaGoodStandingValid)review.push('Confirm the actual COIDA letter and its validity; a profile declaration is not evidence.');
  if(Array.isArray(checklist.additionalDocuments)&&checklist.additionalDocuments.length)review.push('Tender-specific returnables still need evidence: '+checklist.additionalDocuments.length+' listed item(s).');
  if(requirementsKnown)review.push('Profile matching does not verify the full official tender pack, all mandatory returnables, addenda or bidder evidence. Complete the documented application checks before treating the bid as ready.');
  let score = applicable === 0 ? 0.5 : met.length / applicable;
  const tenderProvince = (tender.province || '').toLowerCase();
  const profileProvince = (profile.province || '').toLowerCase();
  if (tenderProvince && profileProvince) {
    if (tenderProvince === profileProvince || tenderProvince === 'national') {
      score += 0.1;
      met.push(tenderProvince === 'national' ? 'National tender; open to every province.' : `Same province as the profile (${tender.province}).`);
    } else {
      score -= 0.1;
      gaps.push(`Tender is in ${tender.province}; profile is registered in ${profile.province}.`);
    }
  }
  score = Math.max(0, Math.min(1, score));

  let verdict: ShortlistVerdict = gaps.length === 0 ? 'ready' : gaps.length === 1 ? 'close' : 'gaps';
  // A known unresolved mandatory check is never green, even when every check
  // the profile can settle is met. This is the one rule the shortlist and the
  // digest both read, because both come through this function.
  const manualReview = review.length > 0 && gaps.length === 0 && requirementsKnown;
  if (verdict === 'ready' && review.length > 0) verdict = 'close';
  if (!requirementsKnown) {
    // Never claim readiness from a requirements list we do not have.
    verdict = 'unchecked';
    gaps.push('Requirements not read yet. Use Analyze on the tender document to check CSD, SARS, B-BBEE and COIDA.');
    score = Math.min(score, 0.5);
  }

  return {
    title: tender.title || 'Untitled tender',
    referenceNumber: tender.referenceNumber || '',
    issuingDepartment: tender.issuingDepartment || '',
    province: tender.province || '',
    category: tender.category || '',
    closingDate: closing.toISOString(),
    daysToClose,
    estimatedBudget: tender.estimatedBudget || '',
    verdict,
    score,
    metCount: met.length,
    gapCount: gaps.length,
    gaps,
    met,
    review,
    manualReview
  };
}

const VERDICT_ORDER: Record<ShortlistVerdict, number> = { ready: 0, close: 1, unchecked: 2, gaps: 3 };

export function buildMorningShortlist(
  tenders: ShortlistTender[],
  profile: ShortlistProfile,
  now: Date
): ShortlistItem[] {
  return tenders
    .map(t => rankTenderAgainstProfile(t, profile, now))
    .filter((x): x is ShortlistItem => x !== null)
    .sort((a, b) =>
      VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] ||
      b.score - a.score ||
      a.daysToClose - b.daysToClose
    );
}
