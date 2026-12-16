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

import { cidbNeedsManualLogic, cidbTokens } from '../utils/cidbGradeText';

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
  extractedComplianceChecklist?: {
    csdRequired?: boolean;
    sarsPinRequired?: boolean;
    bbbeeRequired?: boolean;
    coidaRequired?: boolean;
    compulsoryBriefing?: boolean;
    subcontracting30Percent?: boolean;
    additionalDocuments?: string[];
  };
}

export interface ShortlistProfile {
  csdNumber?: string;
  taxComplianceStatusPin?: string;
  /** True when a saved PIN exists but cannot be decrypted right now: the
   *  tenant DID save one, so the requirement reads as met. */
  taxComplianceStatusPinUnavailable?: boolean;
  bbbeeLevel?: number;
  coidaGoodStandingValid?: boolean;
  cidbGrading?: string;
  province?: string;
}

/** 'unchecked': the feed does not carry this tender's requirements, so no verdict is claimed. */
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
  /** Unresolved terms that need a person, distinct from missing profile evidence. */
  review: string[];
  /** An amber flag on an otherwise matching profile; the verdict enum stays stable. */
  manualReview: boolean;
  /** 0..1 share of applicable requirements met, after the province tweak. */
  score: number;
  metCount: number;
  gapCount: number;
  /** Evidence strings for every unmet requirement. */
  gaps: string[];
  /** Evidence strings for met requirements, so the list shows WHY it matched. */
  met: string[];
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
    // The PE alternative already states the lower permitted grade, e.g.
    // "7CE or 6CE PE". Do not apply a second one-grade reduction.
    return held.pe && held.grade >= required.grade;
  }
  return held.grade >= required.grade;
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
  if (required && cidbNeedsManualLogic(required)) return false;
  const need = parseCidbGradings(required);
  if (need.length === 0) return !required?.trim(); // an unreadable stated bar is not a pass
  const have = parseCidbGradings(held);
  if (have.length === 0) return false;
  return need.some(req => have.some(h => h.className === req.className && meetsGrade(h, req)));
}

/** Why the held grading does not clear the requirement, in plain words. */
function cidbGap(required: string, held: string): string {
  const need = parseCidbGradings(required);
  const have = parseCidbGradings(held);
  if (have.length === 0) {
    return `Tender requires CIDB ${required}; "${held}" is not a readable CIDB grading (one digit and two letters, e.g. 6CE).`;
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

  const requirementsKnown = Boolean(tender.extractedComplianceChecklist);
  const checklist = tender.extractedComplianceChecklist || {};
  const met: string[] = [];
  const gaps: string[] = [];
  const reviews: string[] = [];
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

  const hasSarsPin = Boolean((profile.taxComplianceStatusPin || '').trim()) || Boolean(profile.taxComplianceStatusPinUnavailable);
  check(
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

  if (checklist.compulsoryBriefing === true) {
    reviews.push('Tender requires a compulsory briefing: confirm you can attend or verify attendance and proof in the official tender pack.');
  }
  if (checklist.subcontracting30Percent === true) {
    reviews.push('Tender requires 30% subcontracting: confirm the stated condition and required evidence in the official tender pack.');
  }
  const returnables = Array.isArray(checklist.additionalDocuments)
    ? [...new Set(checklist.additionalDocuments.filter((entry): entry is string => typeof entry === 'string').map(entry => entry.trim()).filter(Boolean))]
    : [];
  if (returnables.length) {
    // This same evidence goes into email. Do not echo arbitrary extracted
    // text from an uploaded tender pack into a message.
    reviews.push(`Returnables: confirm ${returnables.length} identified item${returnables.length === 1 ? '' : 's'} against the official tender pack.`);
  }

  if (tender.cidbGradingRequired?.trim()) {
    applicable += 1;
    const held = (profile.cidbGrading || '').trim();
    const stated = parseCidbGradings(tender.cidbGradingRequired);
    if (!stated.length) {
      reviews.push('CIDB: the stated grading could not be read as a class and grade. Check the official tender pack.');
    } else if (cidbNeedsManualLogic(tender.cidbGradingRequired)) {
      reviews.push('CIDB: multiple grading terms need manual review. Check which classes and grades must be held together and which are alternatives.');
    } else if (cidbQualifies(tender.cidbGradingRequired, held)) {
      const standardMatch = stated.some(required => !required.pe && parseCidbGradings(held)
        .some(grade => grade.className === required.className && meetsGrade(grade, required)));
      if (standardMatch) {
        met.push(`CIDB grading ${held} meets the required ${tender.cidbGradingRequired}.`);
      } else {
        reviews.push('CIDB: profile matches the stated PE grade. Confirm the buyer’s conditions for the PE route in the official tender pack.');
      }
    } else if (held) {
      gaps.push(cidbGap(tender.cidbGradingRequired, held));
    } else {
      gaps.push(`Tender requires CIDB ${tender.cidbGradingRequired}; profile has no CIDB grading on file.`);
    }
  }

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
  const manualReview = requirementsKnown && reviews.length > 0 && gaps.length === 0;
  if (manualReview) verdict = 'close';
  if (reviews.length > 0) score = Math.min(score, 0.5);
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
    manualReview,
    review: reviews,
    score,
    metCount: met.length,
    gapCount: gaps.length,
    gaps,
    met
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
