/** One entry point for turning a downloaded or uploaded tender file into text: PDF, scanned PDF (OCR) or Word .docx. */
import { extractTextFromPdf, type IParsedDocumentResult } from '../services/documentParser';
import { isOle, isZip, readDocx } from '../services/docxReader';
import { ocrAvailable, ocrPdf, OcrBusyError, type OcrResult } from './ocr';

export type TextFailure = 'unsupported' | 'no_text' | 'ocr_busy' | 'ocr_unavailable' | 'bad_file';

export interface DocumentText {
  ok: boolean;
  kind?: 'pdf' | 'docx' | 'pdf-ocr';
  text?: string;
  pageCount?: number;
  ocr?: Pick<OcrResult, 'pagesRead' | 'totalPages' | 'stoppedEarly'>;
  failure?: TextFailure;
  detail?: string;
  /** Title/reference/department guesses, for plain PDFs only. */
  parsed?: IParsedDocumentResult;
}

const MIN_TEXT = 40;
const isPdf = (b: Uint8Array) => b.length > 5 && Buffer.from(b.subarray(0, 5)).toString('latin1') === '%PDF-';

export async function readDocumentText(buf: Buffer, opts: { allowOcr?: boolean; ocr?: { budgetMs?: number; onProgress?: (pagesRead: number, totalPages: number) => void } } = {}): Promise<DocumentText> {
  if (isPdf(buf)) {
    const parsed = await extractTextFromPdf(buf);
    const text = (parsed.text || '').trim();
    // Page markers alone ("-- 1 of 3 --") are not text: a scan has none of its own.
    const real = text.replace(/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/gm, '').trim();
    if (parsed.success && real.length >= MIN_TEXT) return { ok: true, kind: 'pdf', text, pageCount: parsed.pageCount, parsed };
    if (opts.allowOcr === false) return { ok: false, failure: 'no_text', detail: 'scanned PDF' };
    if (!ocrAvailable()) return { ok: false, failure: 'ocr_unavailable' };
    try {
      const o = await ocrPdf(new Uint8Array(buf), opts.ocr || {});
      const ocrReal = o.text.replace(/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/gm, '').trim();
      if (ocrReal.length < MIN_TEXT) return { ok: false, failure: 'no_text', detail: 'OCR found no readable text' };
      return { ok: true, kind: 'pdf-ocr', text: o.text, pageCount: o.totalPages, ocr: { pagesRead: o.pagesRead, totalPages: o.totalPages, stoppedEarly: o.stoppedEarly } };
    } catch (err) {
      if (err instanceof OcrBusyError) return { ok: false, failure: 'ocr_busy' };
      return { ok: false, failure: 'bad_file', detail: 'OCR failed' };
    }
  }
  if (isZip(buf)) {
    const d = readDocx(buf);
    if (!d.ok) return { ok: false, failure: 'unsupported', detail: 'zip, Excel or PowerPoint file' };
    if (d.text.length < MIN_TEXT) return { ok: false, failure: 'no_text', detail: 'Word file has no text' };
    return { ok: true, kind: 'docx', text: d.text };
  }
  if (isOle(buf)) return { ok: false, failure: 'unsupported', detail: 'old Word .doc or Excel .xls (save as .docx)' };
  return { ok: false, failure: 'unsupported', detail: 'unknown file type' };
}
