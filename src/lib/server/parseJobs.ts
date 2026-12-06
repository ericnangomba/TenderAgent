/** Background document reading. A long scanned PDF cannot be read inside one web
 *  request (the host in front of the API cuts requests at about 26 seconds), so the
 *  upload returns a job id at once and the page polls for progress and the result.
 *  Jobs live in memory only: scoped to the signed-in user, deleted once the result
 *  has been delivered, and dropped after 10 minutes. Nothing is written to disk. */
import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { readDocumentText } from './documentText';

const OCR_JOB_BUDGET_MS = Number(process.env.OCR_JOB_BUDGET_MS) > 0 ? Number(process.env.OCR_JOB_BUDGET_MS) : 150_000;
const TTL_MS = 10 * 60_000;
const MAX_RUNNING = 3;
const BUSY_WAIT_MS = 120_000;

interface Job {
  id: string; userId: string; createdAt: number;
  status: 'running' | 'done' | 'failed';
  progress: { pagesRead: number; totalPages: number | null; phase: 'reading' | 'waiting' };
  result?: any; error?: string;
}

export function registerParseJobRoutes(app: Express, deps: { read?: typeof readDocumentText } = {}): { jobs: Map<string, Job> } {
  const read = deps.read || readDocumentText;
  const jobs = new Map<string, Job>();
  const sweep = () => { const now = Date.now(); for (const [id, j] of jobs) if (now - j.createdAt > TTL_MS) jobs.delete(id); };

  const WHY: Record<string, string> = {
    unsupported: 'This file type is not read here. Use a PDF or a Word .docx file.',
    own_skeleton: 'This is the draft Bid Skeleton that TenderAgent produced, not a tender. Upload the tender document itself (the PDF or Word file from the municipality or department).',
    old_doc: 'This is an old-format Word .doc that cannot be read here. Open it in Word and use Save As .docx (or PDF), then upload that.',
    no_text: 'No readable text was found, even after trying OCR.',
    ocr_busy: 'Other scanned documents are being read right now. Try again in a minute.',
    ocr_unavailable: 'This is a scanned PDF and OCR is not available on this server.',
    bad_file: 'The file could not be read.',
  };

  async function run(job: Job, buffer: Buffer): Promise<void> {
    try {
      const started = Date.now();
      for (;;) {
        const doc = await read(buffer, { ocr: { budgetMs: OCR_JOB_BUDGET_MS, onProgress: (pagesRead, totalPages) => { job.progress = { pagesRead, totalPages, phase: 'reading' }; } } });
        if (!doc.ok && doc.failure === 'ocr_busy' && Date.now() - started < BUSY_WAIT_MS) {
          job.progress = { ...job.progress, phase: 'waiting' };
          await new Promise(r => setTimeout(r, 3000));
          continue;
        }
        if (doc.ok) {
          job.result = { ...(doc.parsed || { success: true, text: doc.text, pageCount: doc.pageCount || 1 }), kind: doc.kind, ...(doc.ocr ? { ocr: doc.ocr } : {}) };
          job.status = 'done';
        } else {
          job.error = WHY[doc.failure || 'bad_file'];
          job.status = 'failed';
        }
        return;
      }
    } catch {
      job.error = WHY.bad_file;
      job.status = 'failed';
    }
  }

  app.post('/api/parse-jobs', async (req: Request, res: Response) => {
    if (!req.auth) { res.status(401).json({ success: false, error: 'authentication_required' }); return; }
    const { base64Data } = req.body || {};
    if (typeof base64Data !== 'string' || !base64Data) { res.status(400).json({ success: false, error: 'No file provided.' }); return; }
    if (base64Data.length > 40_000_000) { res.status(413).json({ success: false, error: 'document too large (max ~30MB PDF)' }); return; }
    sweep();
    const running = [...jobs.values()].filter(j => j.status === 'running');
    if (running.some(j => j.userId === req.auth!.userId)) { res.status(429).json({ success: false, error: 'You already have a document being read. Wait for it to finish.' }); return; }
    if (running.length >= MAX_RUNNING) { res.status(429).json({ success: false, error: 'server_busy' }); return; }
    const job: Job = { id: crypto.randomBytes(16).toString('hex'), userId: req.auth.userId, createdAt: Date.now(), status: 'running', progress: { pagesRead: 0, totalPages: null, phase: 'reading' } };
    jobs.set(job.id, job);
    const buffer = Buffer.from(base64Data, 'base64');
    setImmediate(() => { void run(job, buffer); });
    res.status(202).json({ success: true, jobId: job.id });
  });

  app.get('/api/parse-jobs/:id', (req: Request, res: Response) => {
    if (!req.auth) { res.status(401).json({ success: false, error: 'authentication_required' }); return; }
    sweep();
    const job = jobs.get(String(req.params.id));
    if (!job || job.userId !== req.auth.userId) { res.status(404).json({ success: false, error: 'job_not_found' }); return; }
    res.setHeader('Cache-Control', 'no-store');
    if (job.status === 'running') { res.json({ success: true, status: 'running', progress: job.progress }); return; }
    jobs.delete(job.id); // delivered once, then gone
    if (job.status === 'done') { res.json({ success: true, status: 'done', result: job.result }); return; }
    res.json({ success: true, status: 'failed', error: job.error });
  });

  return { jobs };
}
