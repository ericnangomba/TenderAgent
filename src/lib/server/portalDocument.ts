/**
 * Pull a public tender document from the National Treasury eTenders portal and
 * read its text. Only the document links the portal itself listed for that
 * tender are fetched, only from www.etenders.gov.za, only PDFs, with a size cap
 * and a timeout. Every failure maps to a plain reason the UI can show.
 */
import { readDocumentText, type DocumentText } from './documentText';

export const PORTAL_HOST = 'www.etenders.gov.za';
export const MAX_DOC_BYTES = 25 * 1024 * 1024;
export const MAX_DOCS_PER_TENDER = 3;
export const MAX_TEXT_CHARS = 1_500_000;
const FETCH_TIMEOUT_MS = 45_000;

export interface PortalDoc { title: string; url: string }

export type DocFailure = 'not_allowed' | 'too_large' | 'not_pdf' | 'upstream' | 'no_text' | 'ocr_busy' | 'ocr_unavailable';

export interface DocReadResult {
  ok: boolean;
  failure?: DocFailure;
  detail?: string;
  title: string;
  text?: string;
  pageCount?: number;
  bytes?: number;
  kind?: DocumentText['kind'];
  ocr?: DocumentText['ocr'];
}

export function isPortalDownloadUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname.toLowerCase() === PORTAL_HOST && u.pathname.toLowerCase() === '/home/download';
  } catch {
    return false;
  }
}

/** Read the body but stop as soon as the cap is passed, whatever Content-Length claims. */
async function readCapped(res: Response, cap: number): Promise<Buffer | null> {
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > cap) return null;
  if (!res.body) {
    const b = Buffer.from(await res.arrayBuffer());
    return b.length > cap ? null : b;
  }
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

export async function readPortalDocument(doc: PortalDoc, opts: { fetchImpl?: typeof fetch; maxBytes?: number } = {}): Promise<DocReadResult> {
  const title = doc.title || 'document';
  if (!isPortalDownloadUrl(doc.url)) return { ok: false, failure: 'not_allowed', title };
  const doFetch = opts.fetchImpl || fetch;
  const cap = opts.maxBytes ?? MAX_DOC_BYTES;
  let buf: Buffer | null;
  try {
    const res = await doFetch(doc.url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { 'user-agent': 'TenderAgent/1.0 (public tender documents)' } });
    if (!res.ok) return { ok: false, failure: 'upstream', detail: `portal answered ${res.status}`, title };
    buf = await readCapped(res, cap);
  } catch (err: any) {
    return { ok: false, failure: 'upstream', detail: err?.name === 'TimeoutError' ? 'portal timed out' : 'portal not reachable', title };
  }
  if (!buf) return { ok: false, failure: 'too_large', detail: `over ${Math.round(cap / 1024 / 1024)} MB`, title };
  const got = await readDocumentText(buf);
  if (!got.ok) {
    const failure: DocFailure = got.failure === 'unsupported' || got.failure === 'bad_file' ? 'not_pdf' : got.failure === 'ocr_busy' ? 'ocr_busy' : got.failure === 'ocr_unavailable' ? 'ocr_unavailable' : 'no_text';
    return { ok: false, failure, detail: got.detail, title, bytes: buf.length };
  }
  return { ok: true, title, text: got.text, pageCount: got.pageCount, bytes: buf.length, kind: got.kind, ocr: got.ocr };
}

export interface TenderDocumentResult {
  success: boolean;
  text: string;
  truncated: boolean;
  read: { title: string; pages: number; kind?: string; ocr?: { pagesRead: number; totalPages: number; stoppedEarly: boolean } }[];
  /** True when any text came from OCR of scanned pages: the UI must say so. */
  usedOcr?: boolean;
  skipped: { title: string; reason: string }[];
  error?: 'no_document' | 'unreadable';
  message?: string;
}

const REASON: Record<DocFailure, string> = {
  not_allowed: 'link is not an eTenders download',
  too_large: 'file is too large to read here',
  not_pdf: 'not a PDF or Word (.docx) file, so it is not read here',
  upstream: 'the portal did not return it',
  no_text: 'no readable text found, even after trying OCR',
  ocr_busy: 'another scanned document is being read, try again in a minute',
  ocr_unavailable: 'it is a scan and OCR is not available on this server'
};

export async function readTenderDocuments(docs: PortalDoc[], opts: { fetchImpl?: typeof fetch; maxBytes?: number } = {}): Promise<TenderDocumentResult> {
  const empty = { text: '', truncated: false, read: [], skipped: [] as { title: string; reason: string }[] };
  if (!docs.length) {
    return { success: false, ...empty, error: 'no_document', message: 'The eTenders portal lists no document for this tender.' };
  }
  const read: TenderDocumentResult['read'] = [];
  const skipped: TenderDocumentResult['skipped'] = [];
  const parts: string[] = [];
  let tried = 0;
  for (const d of docs) {
    if (tried >= MAX_DOCS_PER_TENDER) {
      skipped.push({ title: d.title, reason: `only the first ${MAX_DOCS_PER_TENDER} documents are read` });
      continue;
    }
    tried++;
    const r = await readPortalDocument(d, opts);
    if (r.ok && r.text) {
      parts.push(docs.length > 1 ? `--- ${r.title} ---\n${r.text}` : r.text);
      read.push({ title: r.title, pages: r.pageCount || 1, kind: r.kind, ...(r.ocr ? { ocr: r.ocr } : {}) });
    } else {
      skipped.push({ title: r.title, reason: REASON[r.failure || 'upstream'] + (r.failure === 'upstream' && r.detail ? ` (${r.detail})` : '') });
    }
  }
  if (!read.length) {
    return { success: false, ...empty, skipped, error: 'unreadable', message: `Could not read the tender document: ${skipped.map(s => `${s.title} (${s.reason})`).join('; ')}.` };
  }
  let text = parts.join('\n\n');
  let truncated = false;
  if (text.length > MAX_TEXT_CHARS) { text = text.slice(0, MAX_TEXT_CHARS); truncated = true; }
  return { success: true, text, truncated, read, skipped, usedOcr: read.some(r => r.kind === 'pdf-ocr') };
}
