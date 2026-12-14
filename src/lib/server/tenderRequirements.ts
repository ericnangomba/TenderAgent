/**
 * Requirements an analysis read out of a tender document, written back onto the
 * tender's own feed record.
 *
 * The public feed carries no requirement list, so without this every tender in
 * the shortlist reads "Not checked" and the Ready / Close / Gaps verdict never
 * fires on live data. Once one analysis has read a tender's document, the
 * checklist it found belongs to the tender, not to the account that ran it, so
 * it is kept on the shared record and every tenant's shortlist can use it.
 *
 * Rules this file keeps:
 * - Only a reading that found something is stored. An empty checklist is not
 *   evidence that the tender asks for nothing, so it never overwrites a record.
 * - The reading is stamped with when it was made, so the UI can say how fresh
 *   it is and a stale reading is never mistaken for a fresh one.
 * - Nothing is invented: the fields come from the analyzer's own record.
 */
import type { TenderArchiveStore } from './tenderArchive';

export interface StoredRequirements {
  extractedComplianceChecklist: Record<string, any>;
  cidbGradingRequired?: string;
  /** When this reading was made (ISO 8601). */
  requirementsReadAt: string;
}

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
  if (!asked) return null;
  const cidb = typeof record?.cidbGradingRequired === 'string' ? record.cidbGradingRequired.trim() : '';
  return {
    extractedComplianceChecklist: checklist,
    ...(cidb ? { cidbGradingRequired: cidb } : {}),
    requirementsReadAt: readAt.toISOString(),
  };
}

/**
 * Put that reading on the feed record with this reference. Returns false when
 * the reference is not a tender we hold, so an analysis of an arbitrary
 * document never creates a tender.
 */
export async function recordTenderRequirements(
  store: Map<string, any>,
  archive: TenderArchiveStore | undefined,
  referenceNumber: string | undefined,
  record: any,
  now: Date = new Date(),
): Promise<boolean> {
  const ref = typeof referenceNumber === 'string' ? referenceNumber.trim() : '';
  if (!ref) return false;
  const requirements = requirementsFromRecord(record, now);
  if (!requirements) return false;

  // Only an existing shared tender record is updated: an analysis of an
  // arbitrary document must never create one.
  const hit = Array.from(store.entries()).find(
    ([, tender]: [string, any]) => tender && !tender.tenantId && tender.referenceNumber === ref,
  );
  if (!hit) return false;
  const [key, existing] = hit;

  const updated = { ...existing, ...requirements, requirementsKnown: true };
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

