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

export interface ShortlistTender {
  title?: string;
  referenceNumber?: string;
  issuingDepartment?: string;
  closingDate?: string | Date;
  province?: string;
  category?: string;
  cidbGradingRequired?: string;
  estimatedBudget?: string;
  extractedComplianceChecklist?: {
    csdRequired?: boolean;
    sarsPinRequired?: boolean;
    bbbeeRequired?: boolean;
    coidaRequired?: boolean;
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

function parseClosingDate(value: string | Date | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Extract the grade digits from a CIDB string like '7CE (or 6CE PE)'. */
export function cidbGradeDigits(grading: string | undefined): number[] {
  if (!grading) return [];
  const out: number[] = [];
  for (const m of grading.matchAll(/([1-9])\s*[A-Z]{2}/g)) out.push(Number(m[1]));
  return out;
}

/**
 * A contractor qualifies for a required grade when their own grade digit is
 * less than or equal to the highest digit the tender accepts (lower digit =
 * higher capability in CIDB). '7CE (or 6CE PE)' accepts digits 6 and 7, so a
 * 6GB, 7CE or 5CE contractor qualifies; an 8CE contractor does not.
 */
export function cidbQualifies(required: string | undefined, held: string | undefined): boolean {
  const requiredDigits = cidbGradeDigits(required);
  if (requiredDigits.length === 0) return true; // nothing parseable = no bar to check
  const heldDigits = cidbGradeDigits(held);
  if (heldDigits.length === 0) return false;
  const bar = Math.max(...requiredDigits);
  return heldDigits.some(d => d <= bar);
}

export function rankTenderAgainstProfile(
  tender: ShortlistTender,
  profile: ShortlistProfile,
  now: Date
): ShortlistItem | null {
  const closing = parseClosingDate(tender.closingDate);
  if (!closing) return null;
  const daysToClose = Math.ceil((closing.getTime() - now.getTime()) / DAY_MS);
  if (daysToClose < 0) return null; // already closed: not a morning candidate

  const requirementsKnown = Boolean(tender.extractedComplianceChecklist);
  const checklist = tender.extractedComplianceChecklist || {};
  const met: string[] = [];
  const gaps: string[] = [];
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

  if (tender.cidbGradingRequired) {
    applicable += 1;
    if (cidbQualifies(tender.cidbGradingRequired, profile.cidbGrading)) {
      met.push(`CIDB grading ${profile.cidbGrading} meets the required ${tender.cidbGradingRequired}.`);
    } else if ((profile.cidbGrading || '').trim()) {
      gaps.push(`Tender requires CIDB ${tender.cidbGradingRequired}; profile holds ${profile.cidbGrading}.`);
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
