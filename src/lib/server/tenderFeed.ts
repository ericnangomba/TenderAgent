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

export interface TenderFeedDeps {
  foundation: Foundation;
  store: Map<string, any>;
  /** Feed health for the UI ("updated at", last error). Defaults to an idle status. */
  status?: FeedStatus;
  /** Pulls Treasury open data into the store. Absent in tests that never call out. */
  refresh?: () => Promise<unknown>;
}

const MIN_MANUAL_REFRESH_MS = 5 * 60 * 1000;

export function registerTenderFeedRoutes(app: Express, deps: TenderFeedDeps): void {
  const { foundation, store, refresh } = deps;
  const status = deps.status || createFeedStatus();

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
  app.get('/api/scrape', (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const province = typeof req.query.province === 'string' ? req.query.province : '';
    let records = Array.from(store.values()).filter((t: any) => !t.tenantId && t.closingDate && Date.parse(t.closingDate) > Date.now());
    if (q) records = records.filter((t: any) => `${t.title} ${t.issuingDepartment} ${t.referenceNumber} ${t.rawTextExcerpt}`.toLowerCase().includes(q));
    // Province is not in the source data. A province filter only keeps records that state one.
    if (province && province !== 'All Provinces') records = records.filter((t: any) => (t.province || '').toLowerCase().includes(province.toLowerCase()));
    records.sort((a: any, b: any) => Date.parse(a.closingDate) - Date.parse(b.closingDate));
    const leads = records.map((t: any) => ({
      id: `ocds-${t.referenceNumber}`,
      title: t.title,
      referenceNumber: t.referenceNumber,
      department: t.issuingDepartment || '',
      closingDate: t.closingDate,
      province: t.province || '',
      category: t.category || '',
      budgetEst: t.estimatedBudget || '',
      link: t.sourceUrl || '',
      snippet: String(t.rawTextExcerpt || '').slice(0, 240),
      source: t.source || status.source,
      csdMandatory: false,
      cidbGrading: t.cidbGradingRequired,
      rawSampleText: t.rawTextExcerpt,
      documents: t.documents || []
    }));
    res.json({ success: true, leads, count: leads.length, source: leads.length ? status.source : 'No tenders loaded yet', status });
  });


  // Tender List
  app.get('/api/tenders', (req: Request, res: Response) => {
    let tenders = Array.from(store.values());
    // Untagged records are the shared public feed; tagged records belong to one
    // tenant only. Anonymous callers must NEVER receive tenant-tagged items.
    tenders = req.auth
      ? tenders.filter((t: any) => !t.tenantId || t.tenantId === req.auth!.tenantId)
      : tenders.filter((t: any) => !t.tenantId);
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
    const tenders = Array.from(store.values()).filter(
      (t: any) => !t.tenantId || t.tenantId === req.auth!.tenantId
    );
    const items = buildMorningShortlist(tenders, profile as any, new Date());
    res.json({ success: true, count: items.length, items, generatedAt: new Date().toISOString(), status });
  });
}
