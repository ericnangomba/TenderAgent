/**
 * Live tender feed from National Treasury's official open-data (OCDS) API:
 * https://ocds-api.etenders.gov.za/api/OCDSReleases  (Open Data Commons PDDL).
 *
 * Only this public Treasury source is read. Nothing is invented: a field the
 * source does not carry (province, CIDB grade, requirements) stays empty, and
 * the UI says so. A failed pull keeps the previous records and records the
 * error; it never fills the feed with placeholders.
 */
import { cidbCandidateText, cidbTokens } from '../utils/cidbGradeText';
import { sanitizeReadings } from './tenderRequirements';

export const OCDS_BASE = 'https://ocds-api.etenders.gov.za/api/OCDSReleases';
export const OCDS_SOURCE_LABEL = 'National Treasury eTenders open data (ocds-api.etenders.gov.za)';
export const PORTAL_SOURCE_LABEL = 'National Treasury eTenders portal (etenders.gov.za)';
export const PORTAL_BASE = 'https://www.etenders.gov.za';
export const OCDS_KEY_PREFIX = 'ocds:';

export interface FeedStatus {
  source: string;
  lastAttemptAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  /** Set when some pages could not be read: the list may be incomplete. */
  warning: string | null;
  openCount: number;
}

export function createFeedStatus(): FeedStatus {
  return { source: OCDS_SOURCE_LABEL, lastAttemptAt: null, lastSyncedAt: null, lastError: null, warning: null, openCount: 0 };
}

function clean(text: unknown): string {
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
}

/** Preserve all candidates so a compound requirement never becomes the first match. */
export function findCidbGrade(text: string): string | undefined {
  return cidbCandidateText(cidbTokens(text));
}

/**
 * What a source record actually is. Most are invitations to bid; some are the
 * buyer closing, awarding or listing a tender it already ran, and those must
 * never be shown to a business as an opportunity to bid on.
 *
 * Read from the record's own words, never guessed: the portal puts the type at
 * the front of the description ("Cancellation of ...", "CANCELLATION- ...",
 * "Regret Letter - ...", "LIST OF BIDDERS- ...", "PUBLICATION OF NAMES: ...").
 * A rule that is too broad would hide a real tender, so every rule is anchored
 * to the opening words or to an explicit phrase, and "re-advert" is not a
 * notice: a re-advertised tender is a live opportunity.
 */
export type NoticeType = 'cancellation' | 'regret' | 'bidder_list' | 'award';

const NOTICE_RULES: { type: NoticeType; pattern: RegExp }[] = [
  { type: 'cancellation', pattern: /^\s*(?:tender\s+)?cancel(?:l)?ation\b/i },
  { type: 'cancellation', pattern: /^\s*cancelled\b/i },
  { type: 'cancellation', pattern: /expired\s+tender\s+validity/i },
  // Said mid-sentence, but explicitly about the tender itself.
  { type: 'cancellation', pattern: /\b(?:would\s+like\s+to|wishes\s+to|hereby)\s+cancel\s+the\s+tender\b/i },
  { type: 'cancellation', pattern: /\btender\s+(?:has\s+been|is|was)\s+cancel(?:l)?ed\b/i },
  // The portal sometimes appends the type to the work description instead of
  // leading with it: "... for a period of 7 years. - Cancellation".
  { type: 'cancellation', pattern: /(?:^|[-\u2013:(\s])cancel(?:l)?ation\s*\)?\s*$/i },
  { type: 'regret', pattern: /^\s*regret\s+letter\b/i },
  { type: 'bidder_list', pattern: /^\s*list\s+of\s+(?:bidders|participants)\b/i },
  { type: 'bidder_list', pattern: /^\s*publication\s+of\s+names\b/i },
  { type: 'award', pattern: /^\s*award(?:ed)?(?:\s+notice)?\s*(?:of|[-:–]|\b)/i },
];

/**
 * The notice type of a whole record. The description is checked first and on
 * its own, because a prefix rule must see the opening words: the OCDS title is
 * often just the reference ("E0526BMSERIC"), which would hide the words behind
 * it if the two were joined.
 */
export function recordNoticeType(title: string | undefined, description: string | undefined, status?: string | null): NoticeType | null {
  return noticeTypeOf(description, status) || noticeTypeOf(title, status);
}

/** The notice type of a source record, or null when it is an invitation to bid. */
export function noticeTypeOf(text: string | undefined | null, status?: string | null): NoticeType | null {
  const t = typeof text === 'string' ? text.trim() : '';
  if (t) for (const rule of NOTICE_RULES) if (rule.pattern.test(t)) return rule.type;
  // The source sometimes says it in the status instead of the words.
  if (typeof status === 'string' && /cancel|unsuccessful/i.test(status)) return 'cancellation';
  return null;
}

export interface OcdsTenderRecord {
  title: string;
  referenceNumber: string;
  issuingDepartment: string;
  closingDate: string;
  province: string;
  category: string;
  estimatedBudget: string;
  cidbGradingRequired?: string;
  rawTextExcerpt: string;
  sourceUrl: string;
  documents: { title: string; url: string }[];
  publishedAt: string | null;
  /** False: this feed does not carry requirements; the analyzer must read the PDF. */
  requirementsKnown: false;
  /** Set when this record is a cancellation, regret, award or bidder list, not an invitation to bid. */
  noticeType?: NoticeType | null;
  source: string;
}

/** Map one OCDS release to a feed record, or null if it is not an open tender. */
export function mapOcdsRelease(release: any, now: Date): OcdsTenderRecord | null {
  const tender = release?.tender;
  if (!tender?.id) return null;
  const end = tender.tenderPeriod?.endDate;
  const endMs = end ? Date.parse(end) : NaN;
  if (Number.isNaN(endMs) || endMs <= now.getTime()) return null;

  const description = clean(tender.description);
  const title = clean(tender.title) || description.slice(0, 120) || `Tender ${tender.id}`;
  const amount = Number(tender.value?.amount);
  const docs = Array.isArray(tender.documents) ? tender.documents : [];
  return {
    title,
    referenceNumber: String(tender.id),
    issuingDepartment: clean(tender.procuringEntity?.name) || clean(release.buyer?.name),
    closingDate: new Date(endMs).toISOString(),
    province: '',
    category: clean(tender.mainProcurementCategory),
    estimatedBudget: amount > 0 ? `R ${amount.toLocaleString('en-ZA')}` : '',
    cidbGradingRequired: findCidbGrade(`${title} ${description}`),
    rawTextExcerpt: description,
    sourceUrl: `https://www.etenders.gov.za/Home/opportunities?id=${encodeURIComponent(String(tender.id))}`,
    documents: docs
      .filter((d: any) => typeof d?.url === 'string' && d.url.startsWith('https://www.etenders.gov.za/'))
      .map((d: any) => ({ title: clean(d.title), url: d.url })),
    publishedAt: tender.tenderPeriod?.startDate || release.date || null,
    requirementsKnown: false,
    noticeType: recordNoticeType(title, description, tender.status),
    source: OCDS_SOURCE_LABEL
  };
}

export interface FetchOpenOptions {
  fetchImpl?: typeof fetch;
  now?: Date;
  /** Look back this many days by publish date. */
  days?: number;
  pageSize?: number;
  maxPages?: number;
  /** Pause between retries of a failing page (ms). */
  retryDelayMs?: number;
  /** How long one page may take before it is treated as no answer (ms). */
  attemptTimeoutMs?: number;
  /** 'auto' (default): portal first, OCDS as fallback. */
  source?: 'auto' | 'ocds' | 'portal';
}

export interface OpenTendersResult {
  records: OcdsTenderRecord[];
  failedPages: number;
}

const fmt = (d: Date) => d.toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const DEFAULT_ATTEMPT_TIMEOUT_MS = 12000;

/**
 * Read one JSON page, retrying only what retrying can fix.
 *
 * The Treasury API answers 500 for some pages at random, so an error STATUS is
 * retried. A thrown network or TLS error is different: the host is not
 * answering at all, and retrying the same page just makes a dead upstream look
 * like a slow one. Those fail the page immediately, so a sync against an
 * unreachable Treasury finishes in seconds instead of minutes and can report
 * the truth while it does.
 */
async function readJsonPage(
  doFetch: typeof fetch,
  url: string,
  attemptTimeoutMs: number,
  retryDelayMs: number
): Promise<{ body: any; status: number }> {
  let status = 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    let res: any;
    try {
      res = await doFetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(attemptTimeoutMs) });
    } catch {
      return { body: null, status };
    }
    status = res.status;
    if (res.ok) {
      try { return { body: await res.json(), status }; } catch { /* truncated body: retry */ }
    }
    if (attempt < 3) await sleep(retryDelayMs);
  }
  return { body: null, status };
}

/**
 * One failure message that names every source that was tried. Naming only the
 * last one reads as if the first source worked, which is how "OCDS API answered
 * no response" hid the fact that the portal had failed too.
 */
export function describeFeedFailure(portalErr: unknown, ocdsErr: unknown, source?: string): string {
  const ocds = String((ocdsErr as any)?.message || ocdsErr);
  if (source === 'ocds') return ocds;
  const portal = String((portalErr as any)?.message || portalErr);
  const silent = (m: string) => /no response/i.test(m);
  if (silent(portal) && silent(ocds)) return 'the portal and the open-data API both gave no response';
  return `portal: ${portal}; open-data API: ${ocds}`;
}

/**
 * Pull recent releases and keep only tenders still open at `now`, deduped by
 * tender id. The Treasury API answers 500 for some pages at random, so each
 * page is retried; a page that keeps failing is skipped and counted, and the
 * pull only throws when nothing could be read at all.
 */
export async function fetchOpenTenders(opts: FetchOpenOptions = {}): Promise<OpenTendersResult> {
  const doFetch = opts.fetchImpl || fetch;
  const now = opts.now || new Date();
  const days = opts.days ?? 30;
  const pageSize = opts.pageSize ?? 100;
  const maxPages = opts.maxPages ?? 30;
  const retryDelay = opts.retryDelayMs ?? 1500;
  const from = fmt(new Date(now.getTime() - days * 86400000));
  const to = fmt(new Date(now.getTime() + 86400000));
  const attemptTimeout = opts.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;

  const byId = new Map<string, OcdsTenderRecord>();
  let failedPages = 0;
  let okPages = 0;
  let lastStatus = 0;
  for (let page = 1; page <= maxPages; page++) {
    const url = `${OCDS_BASE}?PageNumber=${page}&PageSize=${pageSize}&dateFrom=${from}&dateTo=${to}`;
    const read = await readJsonPage(doFetch, url, attemptTimeout, retryDelay);
    if (read.status) lastStatus = read.status;
    const body = read.body;
    if (!body) { failedPages += 1; if (failedPages >= 3 && okPages === 0) break; continue; }
    okPages += 1;
    const releases: any[] = Array.isArray(body?.releases) ? body.releases : [];
    for (const r of releases) {
      const rec = mapOcdsRelease(r, now);
      if (rec) byId.set(rec.referenceNumber, rec);
    }
    if (releases.length < pageSize || !body?.links?.next) break;
  }
  if (okPages === 0) throw new Error(`OCDS API answered ${lastStatus || 'no response'}`);
  return { records: Array.from(byId.values()), failedPages };
}

// ---------------------------------------------------------------------------
// Portal JSON (primary source). The public eTenders portal serves its own
// tender table as anonymous JSON; it carries province, department, category
// and the real closing date, which the OCDS data lacks. It is undocumented, so
// OCDS stays as the fallback. The portal rows also carry personal contact
// details (names, emails, phone numbers): those fields are NEVER copied.
// ---------------------------------------------------------------------------

/** Portal closing dates are SAST wall-clock without an offset. */
export function portalDateToIso(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  const hasZone = /([zZ]|[+-]\d\d:?\d\d)$/.test(value);
  const ms = Date.parse(hasZone ? value : `${value}+02:00`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Public document links only: id + extension + name. Uploader fields (an email) are never copied. */
export function portalDocuments(list: any): { title: string; url: string }[] {
  if (!Array.isArray(list)) return [];
  const out: { title: string; url: string }[] = [];
  for (const d of list) {
    if (!d || d.active === false || typeof d.supportDocumentID !== 'string' || !GUID_RE.test(d.supportDocumentID)) continue;
    const ext = /^\.[a-z0-9]{2,5}$/i.test(String(d.extension || '')) ? String(d.extension).toLowerCase() : '';
    const name = clean(d.fileName) || `${d.supportDocumentID}${ext}`;
    out.push({
      title: name,
      url: `${PORTAL_BASE}/Home/Download?blobName=${d.supportDocumentID}${ext}&downloadedFileName=${encodeURIComponent(name)}`
    });
  }
  return out;
}

/** Up to 200 characters, cut at a word boundary with an ellipsis, never mid-word. */
export function shortTitle(text: string, max = 200): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > 80 ? cut.slice(0, sp) : cut).replace(/[\s,;:-]+$/, '')}...`;
}

export function mapPortalRow(row: any, now: Date): OcdsTenderRecord | null {
  if (!row || row.id == null) return null;
  const closing = portalDateToIso(row.closing_Date);
  if (!closing || Date.parse(closing) <= now.getTime()) return null;
  const description = clean(row.description);
  const ref = clean(row.tender_No) || String(row.id);
  return {
    title: shortTitle(description) || `Tender ${ref}`,
    referenceNumber: ref,
    issuingDepartment: clean(row.department) || clean(row.organ_of_State),
    closingDate: closing,
    province: clean(row.province),
    category: clean(row.category),
    estimatedBudget: '',
    cidbGradingRequired: findCidbGrade(description),
    rawTextExcerpt: description,
    sourceUrl: `${PORTAL_BASE}/Home/opportunities?id=${encodeURIComponent(String(row.id))}`,
    documents: portalDocuments(row.supportDocument),
    publishedAt: portalDateToIso(row.date_Published),
    requirementsKnown: false,
    noticeType: recordNoticeType(shortTitle(description), description, clean(row.status)),
    source: PORTAL_SOURCE_LABEL
  };
}

export async function fetchPortalOpenTenders(opts: FetchOpenOptions = {}): Promise<OpenTendersResult> {
  const doFetch = opts.fetchImpl || fetch;
  const now = opts.now || new Date();
  const length = opts.pageSize ?? 100;
  const maxPages = opts.maxPages ?? 40;
  const retryDelay = opts.retryDelayMs ?? 1500;
  const politeDelay = opts.retryDelayMs === 0 ? 0 : 400;
  const attemptTimeout = opts.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  const byRef = new Map<string, OcdsTenderRecord>();
  let failedPages = 0;
  let okPages = 0;
  let lastStatus = 0;
  let total = Infinity;
  for (let page = 0; page < maxPages && page * length < total; page++) {
    const url = `${PORTAL_BASE}/Home/PaginatedTenderOpportunities?draw=${page + 1}&start=${page * length}&length=${length}&status=1&order%5B0%5D%5Bcolumn%5D=2&order%5B0%5D%5Bdir%5D=desc`;
    const read = await readJsonPage(doFetch, url, attemptTimeout, retryDelay);
    if (read.status) lastStatus = read.status;
    const body = read.body;
    if (!body || !Array.isArray(body.data)) { failedPages += 1; if (okPages === 0 && failedPages >= 2) break; continue; }
    okPages += 1;
    if (typeof body.recordsTotal === 'number') total = body.recordsTotal;
    for (const row of body.data) {
      const rec = mapPortalRow(row, now);
      if (rec) byRef.set(rec.referenceNumber, rec);
    }
    if (body.data.length < length) break;
    if (politeDelay) await sleep(politeDelay);
  }
  if (okPages === 0) throw new Error(`eTenders portal answered ${lastStatus || 'no response'}`);
  return { records: Array.from(byRef.values()), failedPages };
}

/**
 * Refresh the shared store: replace previous OCDS records with the new open set.
 * On failure the old records stay and the error is recorded.
 */
export async function refreshOcdsFeed(
  store: Map<string, any>,
  status: FeedStatus,
  opts: FetchOpenOptions = {}
): Promise<FeedStatus> {
  const now = opts.now || new Date();
  status.lastAttemptAt = now.toISOString();
  try {
    let result: OpenTendersResult;
    let sourceLabel = PORTAL_SOURCE_LABEL;
    try {
      if (opts.source === 'ocds') throw new Error('portal skipped');
      result = await fetchPortalOpenTenders({ ...opts, now });
    } catch (portalErr) {
      if (opts.source === 'portal') throw portalErr;
      // Portal JSON is undocumented and may change: fall back to the official open-data API.
      try {
        result = await fetchOpenTenders({ ...opts, now });
        sourceLabel = OCDS_SOURCE_LABEL;
      } catch (ocdsErr) {
        throw new Error(describeFeedFailure(portalErr, ocdsErr, opts.source));
      }
    }
    const { records, failedPages } = result;
    status.source = sourceLabel;
    // A tender's requirements were read out of its own document, not out of this
    // pull: keep them when the list is replaced, or every hourly sync would
    // erase what an analysis found. They stay keyed by the account that read
    // them, so carrying them over cannot widen who sees them.
    const carried = new Map<string, any>();
    for (const [key, record] of store.entries()) {
      if (!key.startsWith(OCDS_KEY_PREFIX)) continue;
      if (typeof record?.referenceNumber !== 'string') continue;
      const readings = sanitizeReadings(record.requirementsByTenant);
      if (!readings) continue;
      carried.set(record.referenceNumber, { requirementsByTenant: readings });
    }
    for (const key of Array.from(store.keys())) if (key.startsWith(OCDS_KEY_PREFIX)) store.delete(key);
    for (const r of records) {
      const keep = carried.get(r.referenceNumber);
      store.set(OCDS_KEY_PREFIX + r.referenceNumber, keep ? { ...r, ...keep } : r);
    }
    status.openCount = records.length;
    status.lastSyncedAt = now.toISOString();
    status.lastError = null;
    status.warning = failedPages > 0 ? `${failedPages} page${failedPages === 1 ? '' : 's'} could not be read; the list may be incomplete.` : null;
  } catch (err: any) {
    status.lastError = String(err?.message || err).slice(0, 200);
  }
  return status;
}
