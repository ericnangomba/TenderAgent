/**
 * OCR for scanned PDFs, fully local and free: pages are rendered with the
 * canvas that pdf-parse already ships, then read by tesseract.js using the
 * English model bundled in node_modules. No external service, no network,
 * no system packages. One OCR job runs at a time and every job has a page cap
 * and a time budget, so a big scan cannot hold the server.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PDFParse } from 'pdf-parse';

export const OCR_MAX_PAGES = 30;
// The web host in front of the API cuts a request off at about 26 seconds, so a
// long scan must stop reading and answer before that. Pages not read are reported.
export const OCR_TIME_BUDGET_MS = Number(process.env.OCR_TIME_BUDGET_MS) > 0 ? Number(process.env.OCR_TIME_BUDGET_MS) : 15_000;

export interface OcrResult {
  text: string;
  pagesRead: number;
  totalPages: number;
  /** Pages not read because of the page cap or time budget. */
  stoppedEarly: boolean;
}

export class OcrBusyError extends Error { constructor() { super('Another scanned document is being read. Try again in a minute.'); } }

let busy = false;

function modelDir(): string {
  const req = createRequire(path.join(process.cwd(), 'package.json'));
  return path.dirname(req.resolve('@tesseract.js-data/eng/package.json')) + '/4.0.0_best_int';
}

export function ocrAvailable(): boolean {
  try { return fs.existsSync(path.join(modelDir(), 'eng.traineddata.gz')); } catch { return false; }
}

export async function ocrPdf(data: Uint8Array, opts: { maxPages?: number; budgetMs?: number; onProgress?: (pagesRead: number, totalPages: number) => void } = {}): Promise<OcrResult> {
  if (busy) throw new OcrBusyError();
  busy = true;
  const started = Date.now();
  const maxPages = opts.maxPages ?? OCR_MAX_PAGES;
  const budget = opts.budgetMs ?? OCR_TIME_BUDGET_MS;
  const parser = new PDFParse({ data });
  let worker: any = null;
  try {
    const { createWorker } = await import('tesseract.js');
    const info: any = await parser.getInfo();
    const totalPages: number = info.total || info.pages?.length || 1;
    opts.onProgress?.(0, Math.min(totalPages, maxPages));
    worker = await createWorker('eng', 1, { langPath: modelDir(), gzip: true, cacheMethod: 'none' } as any);
    const parts: string[] = [];
    let pagesRead = 0;
    for (let p = 1; p <= Math.min(totalPages, maxPages); p++) {
      if (Date.now() - started > budget) break;
      const shot: any = await parser.getScreenshot({ partial: [p], scale: 2, imageBuffer: true, imageDataUrl: false } as any);
      const img = shot.pages?.[0]?.data;
      if (!img) break;
      const { data: out } = await worker.recognize(Buffer.from(img));
      parts.push(String(out.text || '').trim());
      parts.push(`-- ${p} of ${totalPages} --`);
      pagesRead++;
      opts.onProgress?.(pagesRead, Math.min(totalPages, maxPages));
    }
    const text = parts.filter(Boolean).join('\n').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return { text, pagesRead, totalPages, stoppedEarly: pagesRead < totalPages };
  } finally {
    busy = false;
    try { await worker?.terminate(); } catch { /* ignore */ }
    try { await parser.destroy(); } catch { /* ignore */ }
  }
}
