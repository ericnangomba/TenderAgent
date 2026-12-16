/**
 * Tender feed routes: portal sync + tenant-aware listing.
 *
 * Extracted from server.ts so the SAME handlers run in production and in the
 * test harness - security behavior must be tested against the real code, not
 * a copy.
 *
 * Boundary rules:
 * - POST /api/etenders/sync mutates shared state, so it requires a live
 *   session in EVERY mode (requireAuth), independent of AUTH_REQUIRED. An
 *   anonymous caller can read the public fixture feed but can never write.
 * - Records a sync writes are tagged with the caller's tenant; untagged
 *   records are only the public fixtures seeded at boot.
 * - GET /api/tenders returns untagged (public) records plus the caller's own
 *   tagged records; anonymous callers receive untagged records only.
 * - Paid SerpApi credits stay behind serpApiAccess (signed-in tenant with an
 *   active subscription) regardless of the above.
 */
import type { Express, Request, Response } from 'express';
import type { Foundation } from './foundation';
import { createFeedStatus, type FeedStatus } from './ocdsSync';
import { profileForClient } from './fieldCrypto';
import { buildMorningShortlist } from './morningShortlist';
import { tenderForTenant } from './tenderRequirements';

import { readTenderDocuments, type TenderDocumentResult, type PortalDoc } from './portalDocument';
import type { TenderArchiveStore } from './tenderArchive';

export interface TenderFeedDeps {
  foundation: Foundation;
  store: Map<string, any>;
  /** Feed health for the UI ("updated at", last error). Defaults to an idle status. */
  status?: FeedStatus;
  /** Pulls Treasury open data into the store. Absent in tests that never call out. */
  refresh?: () => Promise<unknown>;
  /** Reads a tender's public portal documents. Tests inject a stub; default hits the portal. */
  readDocuments?: (docs: PortalDoc[]) => Promise<TenderDocumentResult>;
  /** Tenders a sync already stored, read when this process has none in memory. */
  archive?: TenderArchiveStore;
}

const MIN_MANUAL_REFRESH_MS = 5 * 60 * 1000;
const DOC_WINDOW_MS = 10 * 60 * 1000;
const DOC_MAX_PER_WINDOW = 20;
/** How many recently closed tenders stay on the Discovery list as history. */
const CLOSED_HISTORY_LIMIT = 40;

export function registerTenderFeedRoutes(app: Express, deps: TenderFeedDeps): void {
  const { foundation, store, refresh } = deps;
  const status = deps.status || createFeedStatus();
  const readDocuments = deps.readDocuments || ((docs: PortalDoc[]) => readTenderDocuments(docs));
  const docHits = new Map<string, number[]>();
  const archive = deps.archive;

  /**
   * The tenders we can show. This process's feed first; when it holds nothing
   * (a restart during an outage, or a sync that never succeeded here) the
   * tenders a previous sync stored, so a new account still sees a list.
   * Only the shared public feed is archived, so nothing tenant-specific leaks.
   */
  const knownTenders = async (tenantId?: string): Promise<any[]> => {
    const visible = Array.from(store.values()).filter(
      (t: any) => !t.tenantId || (tenantId ? t.tenantId === tenantId : false)
    );
    if (visible.length || !archive) return visible;
    try {
      return await archive.readAll();
    } catch (err: any) {
      console.error(`[tender-feed] could not read the stored tender list: ${String(err?.message || err)}`);
      return [];
    }
  };

  // Analyze straight from the portal: reads the public document(s) the portal
  // lists for one tender. The client only names the tender; the document URLs
  // come from our own stored feed record, never from the request.
  app.post('/api/etenders/document', foundation.requireAuth, async (req: Request, res: Response) => {
    const ref = typeof req.body?.referenceNumber === 'string' ? req.body.referenceNumber.trim() : '';
    const rec: any = ref ? Array.from(store.values()).find((t: any) => !t.tenantId && t.referenceNumber === ref) : null;
    if (!rec) {
      res.status(404).json({ success: false, error: 'unknown_tender', message: 'That tender is not in the current feed.' });
      return;
    }
    const now = Date.now();
    const hits = (docHits.get(req.auth!.tenantId) || []).filter(t => now - t < DOC_WINDOW_MS);
    if (hits.length >= DOC_MAX_PER_WINDOW) {
      res.status(429).json({ success: false, error: 'rate_limited', message: 'Too many document pulls. Try again in a few minutes.' });
      return;
    }
    hits.push(now);
    docHits.set(req.auth!.tenantId, hits);
    const docs: PortalDoc[] = Array.isArray(rec.documents) ? rec.documents : [];
    const result = await readDocuments(docs);
    res.status(result.success ? 200 : result.error === 'no_document' ? 404 : 422).json(result);
  });

  // Manual refresh of the shared feed from Treasury open data. Session required
  // in every mode. Rate-limited: at most one pull per MIN_MANUAL_REFRESH_MS, so
  // the button can never hammer the public API. It writes only the shared
  // public records (never tenant data), then reports the feed's real status.
  app.post('/api/etenders/sync', foundation.requireAuth, async (_req: Request, res: Response) => {
    const last = status.lastAttemptAt ? Date.parse(status.lastAttemptAt) : 0;
    const tooSoon = Date.now() - last < MIN_MANUAL_REFRESH_MS;
    if (!tooSoon && refresh) await refresh();
    res.json({ success: true, refreshed: !tooSoon && Boolean(refresh), status });
  });

  // Discovery feed: the shared public records, as leads. No fixture data.
  // Open tenders come first; tenders that have already closed stay on the list
  // as history (marked closed, newest first), so a Treasury outage never leaves
  // a signed-in person looking at an empty product.
  app.get('/api/scrape', async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const province = typeof req.query.province === 'string' ? req.query.province : '';
    const now = Date.now();
    let records = (await knownTenders()).filter((t: any) => t.closingDate && !Number.isNaN(Date.parse(t.closingDate)));
    if (q) records = records.filter((t: any) => `${t.title} ${t.issuingDepartment} ${t.referenceNumber} ${t.rawTextExcerpt}`.toLowerCase().includes(q));
    // Province is not in the source data. A province filter only keeps records that state one.
    if (province && province !== 'All Provinces') records = records.filter((t: any) => (t.province || '').toLowerCase().includes(province.toLowerCase()));
    const isOpen = (t: any) => Date.parse(t.closingDate) > now;
    const isNotice = (t: any) => Boolean(t.noticeType);
    // Opportunities first: a notice (cancellation, regret, award, bidder list)
    // is reference material, never a live lead, and never counted as open.
    const open = records
      .filter((t: any) => isOpen(t) && !isNotice(t))
      .sort((a: any, b: any) => Date.parse(a.closingDate) - Date.parse(b.closingDate));
    const notices = records
      .filter((t: any) => isOpen(t) && isNotice(t))
      .sort((a: any, b: any) => Date.parse(a.closingDate) - Date.parse(b.closingDate));
    const closed = records
      .filter((t: any) => !isOpen(t))
      .sort((a: any, b: any) => Date.parse(b.closingDate) - Date.parse(a.closingDate))
      .slice(0, CLOSED_HISTORY_LIMIT);
    const leads = [...open, ...notices, ...closed].map((t: any) => ({
      id: `ocds-${t.referenceNumber}`,
      title: t.title,
      referenceNumber: t.referenceNumber,
      department: t.issuingDepartment || '',
      closingDate: t.closingDate,
      closed: Date.parse(t.closingDate) <= now,
      province: t.province || '',
      category: t.category || '',
      budgetEst: t.estimatedBudget || '',
      link: t.sourceUrl || '',
      snippet: String(t.rawTextExcerpt || '').slice(0, 240),
      source: t.source || status.source,
      csdMandatory: false,
      cidbGrading: t.cidbGradingRequired,
      // A notice stays in Discovery so the source is never hidden, but it is
      // labelled and never counted as an opportunity.
      noticeType: t.noticeType || null,
      opportunity: !t.noticeType,
      rawSampleText: t.rawTextExcerpt,
      documents: t.documents || [],
      documentCount: Array.isArray(t.documents) ? t.documents.length : 0
    }));
    res.json({
      success: true,
      leads,
      count: leads.length,
      openCount: open.length,
      closedCount: closed.length,
      noticeCount: notices.length,
      // When the list is from, and whether the last live attempt worked, so the
      // page can say "stored list from <date>" plainly instead of implying live.
      asOf: status.lastSyncedAt,
      live: !status.lastError,
      source: leads.length ? status.source : 'No tenders loaded yet',
      status
    });
  });


  // Tender List
  app.get('/api/tenders', (req: Request, res: Response) => {
    let tenders = Array.from(store.values());
    // Untagged records are the shared public feed; tagged records belong to one
    // tenant only. Anonymous callers must NEVER receive tenant-tagged items.
    tenders = req.auth
      ? tenders.filter((t: any) => !t.tenantId || t.tenantId === req.auth!.tenantId)
      : tenders.filter((t: any) => !t.tenantId);
    // A reading an account made of a tender is theirs alone: show each caller
    // only their own, and never the map that holds everyone's.
    tenders = tenders.map((t: any) => tenderForTenant(t, req.auth?.tenantId));
    res.json({ success: true, count: tenders.length, tenders, status });
  });

  // Morning shortlist: the caller's visible feed ranked against their saved
  // company profile. Session required in every mode - it reads the tenant's
  // profile, so anonymous callers get 401 exactly like /api/profile.
  // Computed fresh from the latest feed on each open ("Nightlist" v1), so a
  // tenant always sees last night's sync ranked with the current profile.
  app.get('/api/shortlist', foundation.requireAuth, async (req: Request, res: Response) => {
    const stored = await foundation.repos.profiles.get(req.auth!.tenantId);
    const profile = stored ? profileForClient(foundation.config.profileFieldKey, stored.profile) : {};
    // Ranked with the caller's own reading of each tender. Another account's
    // analysis must never change this list.
    const tenders = (await knownTenders(req.auth!.tenantId)).map((t: any) => tenderForTenant(t, req.auth!.tenantId));
    const docCounts = new Map<string, number>();
    for (const t of tenders as any[]) docCounts.set(t.referenceNumber, Array.isArray(t.documents) ? t.documents.length : 0);
    const items = buildMorningShortlist(tenders, profile as any, new Date()).map(i => ({ ...i, documentCount: docCounts.get(i.referenceNumber) || 0 }));
    const now = Date.now();
    // Same rule as Discovery and the digest: a notice is not an open tender.
    const openCount = (tenders as any[]).filter((t: any) => !t.noticeType && t.closingDate && Date.parse(t.closingDate) > now).length;
    res.json({
      success: true,
      count: items.length,
      items,
      generatedAt: new Date().toISOString(),
      // Enough for the page to say why a list is empty and when it is from.
      asOf: status.lastSyncedAt,
      live: !status.lastError,
      storedCount: tenders.length,
      openCount,
      status
    });
  });
}
