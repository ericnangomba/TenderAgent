/**
 * Requirements an analysis read out of a tender document, kept for the account
 * that read it.
 *
 * The public feed carries no requirement list, so without a reading every
 * tender in the shortlist says "Requirements not read yet" and the Ready /
 * Close / Gaps verdict never fires on live data. The reading is kept on the
 * tender's own feed record so it survives a restart and the next hourly sync,
 * but it is kept PER ACCOUNT: one account's analysis must never change what
 * another account's shortlist or morning email says about the same tender.
 *
 * Rules this file keeps:
 * - A reading belongs to the tenant that ran the analysis, and only that tenant
 *   ever sees it (see tenderForTenant).
 * - Only a reading that found something is stored. An empty checklist is not
 *   evidence that the tender asks for nothing, so it never overwrites one.
 * - The reading is stamped with when it was made, so the UI can say how fresh
 *   it is and a stale reading is never mistaken for a fresh one.
 * - Nothing is invented: the fields come from the analyzer's own record.
 * - The shared record never carries a reading at the top level. A record that
 *   still has one (written before readings were scoped) is ignored on read, so
 *   an older row cannot leak into anyone's verdict.
 */
import { preserveCidbEvidence } from '../utils/cidbGradeText';
import { detectCidbGrade } from '../utils/extraRequirements';
import type { TenderArchiveStore } from './tenderArchive';

export interface StoredRequirements {
  extractedComplianceChecklist: Record<string, any>;
  cidbGradingRequired?: string;
  requirementsReviewRequired?: boolean;
  /** When this reading was made (ISO 8601). */
  requirementsReadAt: string;
}

/** One tender's readings, keyed by the tenant that made them. */
export type RequirementsByTenant = Record<string, StoredRequirements>;

/** How many accounts' readings one tender keeps. The oldest are dropped first. */
export const MAX_TENANT_READINGS = 50;

const REQUIRED_FLAGS = [
  'csdRequired',
  'sarsPinRequired',
  'bbbeeRequired',
  'coidaRequired',
  'compulsoryBriefing',
  'subcontracting30Percent',
] as const;

/** The requirements worth keeping from an analysis record, or null when it read none. */
export function requirementsFromRecord(record: any, readAt: Date): StoredRequirements | null {
  const checklist = record?.extractedComplianceChecklist;
  if (!checklist || typeof checklist !== 'object' || Array.isArray(checklist)) return null;
  const asked = REQUIRED_FLAGS.some((flag) => checklist[flag] === true)
    || (Array.isArray(checklist.additionalDocuments) && checklist.additionalDocuments.length > 0);
  if (!asked && !record.complianceReliability) return null;
  const cidb = typeof record?.cidbGradingRequired === 'string' ? record.cidbGradingRequired.trim() : '';
  return {
    extractedComplianceChecklist: record.complianceReliability ? {...checklist,additionalDocuments: record.complianceReliability.requirements.filter((r:any)=>r.effect==='mandatory'&& !['csd','sars','bbbee','coida','cidb','briefing','subcontracting'].includes(r.key)).map((r:any)=>String(r.key)).filter((x:string,i:number,a:string[])=>a.indexOf(x)===i)} : checklist,
    ...(cidb ? { cidbGradingRequired: cidb } : {}),
    requirementsReadAt: readAt.toISOString(),
    ...(record.complianceReliability ? {requirementsReviewRequired:true} : {}),
  };
}

/** One stored reading, or null when it is not a reading we can trust. */
function usableReading(entry: any): StoredRequirements | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const checklist = entry.extractedComplianceChecklist;
  if (!checklist || typeof checklist !== 'object' || Array.isArray(checklist)) return null;
  const readAt = typeof entry.requirementsReadAt === 'string' ? entry.requirementsReadAt : '';
  if (!readAt || Number.isNaN(Date.parse(readAt))) return null;
  const cidb = typeof entry.cidbGradingRequired === 'string' ? entry.cidbGradingRequired.trim() : '';
  return {
    extractedComplianceChecklist: checklist,
    ...(cidb ? { cidbGradingRequired: cidb } : {}),
    requirementsReadAt: readAt,
    ...(entry.requirementsReviewRequired===true?{requirementsReviewRequired:true}:{}),
  };
}

/**
 * A readings map with every unusable entry dropped, or null when nothing is
 * left. Used when a reading is written and when a sync carries readings over,
 * so a malformed row never becomes a verdict.
 */
export function sanitizeReadings(input: any): RequirementsByTenant | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out: RequirementsByTenant = {};
  for (const [tenantId, entry] of Object.entries(input as Record<string, any>)) {
    if (!tenantId || !tenantId.trim()) continue;
    const reading = usableReading(entry);
    if (reading) out[tenantId] = reading;
  }
  return Object.keys(out).length ? out : null;
}

/** Keep the newest MAX_TENANT_READINGS so one tender record cannot grow forever. */
function pruneReadings(map: RequirementsByTenant): RequirementsByTenant {
  const entries = Object.entries(map);
  if (entries.length <= MAX_TENANT_READINGS) return map;
  entries.sort((a, b) => Date.parse(b[1].requirementsReadAt) - Date.parse(a[1].requirementsReadAt));
  return Object.fromEntries(entries.slice(0, MAX_TENANT_READINGS));
}

/** This tenant's own reading of the tender, or null when they have not read it. */
export function requirementsForTenant(tender: any, tenantId: string | undefined | null): StoredRequirements | null {
  if (!tenantId || !tender || typeof tender !== 'object') return null;
  const map = sanitizeReadings(tender.requirementsByTenant);
  return map ? map[tenantId] || null : null;
}

/**
 * The tender as one account may see it: the shared public record with that
 * account's own reading laid over it, and every other account's reading and
 * the readings map itself removed. Anonymous callers get the public record with
 * nothing known.
 *
 * A top-level extractedComplianceChecklist / requirementsReadAt on the stored
 * record is dropped rather than shown: those fields were written by the earlier
 * shared-record version, and reading them would let an old row change someone's
 * verdict again. cidbGradingRequired stays as the feed supplies it, because the
 * sync also reads a grade out of the tender's public title and description.
 */
export function tenderForTenant(tender: any, tenantId?: string | null): any {
  if (!tender || typeof tender !== 'object') return tender;
  const { requirementsByTenant: _readings, ...rest } = tender;
  // A checklist sitting at the top level together with a read time is the mark
  // of the earlier shared-record write. Drop it for everyone: an old row must
  // never judge anybody's tender again. A checklist the source itself supplies
  // carries no read time and is left alone.
  const publicPart = typeof rest.requirementsReadAt === 'string'
    ? (() => {
        const { extractedComplianceChecklist: _c, requirementsReadAt: _r, requirementsKnown: _k, requirementsReviewRequired: _review, complianceReliability: _reliability, ...clean } = rest;
        return clean;
      })()
    : rest;
  const excerpt = typeof rest.rawTextExcerpt === 'string' ? rest.rawTextExcerpt : '';
  const publicGrade = preserveCidbEvidence(detectCidbGrade(excerpt), publicPart.cidbGradingRequired);
  const publicView = publicGrade ? { ...publicPart, cidbGradingRequired: publicGrade } : publicPart;
  const mine = requirementsForTenant(tender, tenantId);
  if (!mine) {
    return rest.requirementsReadAt ? { ...publicView, requirementsKnown: false } : publicView;
  }
  const grade = preserveCidbEvidence(publicGrade, mine.cidbGradingRequired);
  return {
    ...publicView,
    extractedComplianceChecklist: mine.extractedComplianceChecklist,
    ...(grade ? { cidbGradingRequired: grade } : {}),
    requirementsReadAt: mine.requirementsReadAt,
    requirementsKnown: true,
    ...(mine.requirementsReviewRequired?{requirementsReviewRequired:true}:{}),
  };
}

/**
 * Put that reading on the feed record with this reference, under the tenant that
 * read it. Returns false when the reference is not a tender we hold, when there
 * is no account to attribute it to, or when the analysis read nothing - so an
 * anonymous run or an arbitrary document never changes the shared list.
 */
export async function recordTenderRequirements(
  store: Map<string, any>,
  archive: TenderArchiveStore | undefined,
  referenceNumber: string | undefined,
  tenantId: string | undefined | null,
  record: any,
  now: Date = new Date(),
): Promise<boolean> {
  const ref = typeof referenceNumber === 'string' ? referenceNumber.trim() : '';
  const tenant = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!ref || !tenant) return false;
  const requirements = requirementsFromRecord(record, now);
  if (!requirements) return false;

  // Only an existing shared tender record is updated: an analysis of an
  // arbitrary document must never create one.
  const hit = Array.from(store.entries()).find(
    ([, tender]: [string, any]) => tender && !tender.tenantId && tender.referenceNumber === ref,
  );
  if (!hit) return false;
  const [key, existing] = hit;

  const readings: RequirementsByTenant = {
    ...(sanitizeReadings(existing.requirementsByTenant) || {}),
    [tenant]: requirements,
  };
  const updated = { ...existing, requirementsByTenant: pruneReadings(readings), requirementsKnown: false };
  store.set(key, updated);
  // Keep it through a restart too. Best effort: a store that is down must never
  // fail an analysis that already succeeded.
  if (archive) {
    try {
      await archive.upsert([updated]);
    } catch (err: any) {
      console.error(`[tender-feed] could not keep the requirements for ${ref}: ${String(err?.message || err)}`);
    }
  }
  return true;
}

/**
 * Forget one account's readings of every tender, in this process and in the
 * stored list. Called only after that account is erased: the reading is derived
 * from a public document, but it is kept under the account's own id, so it goes
 * with the account rather than outliving it. Best effort, like every other
 * cleanup on that path: a store that is down is logged, not thrown.
 */
export async function forgetTenantReadings(
  store: Map<string, any>,
  archive: TenderArchiveStore | undefined,
  tenantId: string,
): Promise<number> {
  const tenant = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!tenant) return 0;
  let changed = 0;
  for (const [key, tender] of Array.from(store.entries())) {
    const readings = tender?.requirementsByTenant;
    if (!readings || typeof readings !== 'object' || !(tenant in readings)) continue;
    const next: RequirementsByTenant = { ...readings };
    delete next[tenant];
    const updated: any = { ...tender };
    if (Object.keys(next).length) updated.requirementsByTenant = next;
    else delete updated.requirementsByTenant;
    store.set(key, updated);
    changed += 1;
  }
  if (archive) {
    try {
      changed += await archive.removeTenantReadings(tenant);
    } catch (err: any) {
      console.error(`[tender-feed] could not remove a deleted account's stored readings: ${String(err?.message || err)}`);
    }
  }
  return changed;
}
