/**
 * Source-clause proof: for every requirement the analyser reports, point at
 * the exact passage of the tender text that triggered it, so a user can check
 * the result in seconds. Pure and deterministic; it only reads the (already
 * redacted) tender text and never invents wording: every clause returned is a
 * verbatim slice of the input.
 *
 * The patterns mirror the rule-based engine in mastraEngine.ts, so the clause
 * shown is the passage that made the engine flag the item.
 */

export type ClauseKey =
  | 'csd' | 'sars' | 'bbbee' | 'coida' | 'cidb' | 'briefing' | 'subcontracting'
  | 'sbd1' | 'sbd4' | 'sbd61' | 'cipc' | 'identity';

export interface SourceClause {
  /** Verbatim passage from the tender text (may be trimmed with an ellipsis). */
  clause: string;
  /** 1-based page when the extracted text carries page markers, else omitted. */
  page?: number;
}

export type SourceClauseMap = Partial<Record<ClauseKey, SourceClause>>;

const PATTERNS: Record<ClauseKey, RegExp> = {
  csd: /CSD|CENTRAL SUPPLIER DATABASE|MAAA/i,
  sars: /SARS|TAX COMPLIANCE|TCS PIN|TAX PIN/i,
  bbbee: /B-BBEE|BBBEE|BROAD-BASED BLACK ECONOMIC|SWORN AFFIDAVIT/i,
  coida: /COIDA|COMPENSATION COMMISSIONER|LETTER OF GOOD STANDING/i,
  cidb: /CIDB|CONSTRUCTION INDUSTRY DEVELOPMENT BOARD/i,
  briefing: /COMPULSORY|BRIEFING SESSION|SITE MEETING|CLARIFICATION MEETING/i,
  subcontracting: /30%|SUBCONTRACTING|DESIGNATED GROUP|TARGETED ENTERPRISES/i,
  sbd1: /\bSBD\s*1\b/i,
  sbd4: /\bSBD\s*4\b/i,
  sbd61: /\bSBD\s*6\.1\b/i,
  cipc: /\bCIPC\b/i,
  identity: /identity documents|certified id/i,
};

// A passage that states an obligation beats one that merely mentions the item.
const OBLIGATION = /\b(must|shall|required|requirement|submit|attach|compulsory|mandatory|returnable|proof of|failure to)\b/i;

const MAX_LEN = 320;
const PAGE_MARKER = /^\s*--\s*(\d+)\s+of\s+\d+\s*--\s*$/;

interface Segment { text: string; page?: number }

function segments(text: string): Segment[] {
  const out: Segment[] = [];
  // The extractor prints "-- N of M --" as a page footer, so text before the first one is page 1.
  let page: number | undefined = /^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/m.test(text) ? 1 : undefined;
  for (const line of text.split('\n')) {
    const m = PAGE_MARKER.exec(line);
    if (m) { page = Number(m[1]) + 1; continue; } // marker is a page footer: what follows is the next page
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Split a line into sentences without breaking on list semicolons or "6.1".
    for (const s of trimmed.split(/(?<=[.!?])\s+(?=[A-Z(])/)) {
      const t = s.trim();
      if (t) out.push({ text: t, page });
    }
  }
  return out;
}

function windowAround(text: string, re: RegExp): string {
  if (text.length <= MAX_LEN) return text;
  const m = re.exec(text);
  const at = m ? m.index : 0;
  let start = Math.max(0, at - MAX_LEN / 2);
  let end = Math.min(text.length, start + MAX_LEN);
  start = Math.max(0, end - MAX_LEN);
  // Snap to word boundaries so the slice stays verbatim and readable.
  if (start > 0) { const sp = text.indexOf(' ', start); if (sp !== -1 && sp < at) start = sp + 1; }
  if (end < text.length) { const sp = text.lastIndexOf(' ', end); if (sp > at) end = sp; }
  return `${start > 0 ? '... ' : ''}${text.slice(start, end)}${end < text.length ? ' ...' : ''}`;
}

export function findSourceClauses(text: string, keys?: ClauseKey[]): SourceClauseMap {
  const segs = segments(text || '');
  const result: SourceClauseMap = {};
  for (const key of keys ?? (Object.keys(PATTERNS) as ClauseKey[])) {
    const re = PATTERNS[key];
    const hits = segs.filter(s => re.test(s.text));
    if (!hits.length) continue;
    const best = hits.find(s => OBLIGATION.test(s.text)) ?? hits[0];
    result[key] = { clause: windowAround(best.text, re), ...(best.page ? { page: best.page } : {}) };
  }
  return result;
}
