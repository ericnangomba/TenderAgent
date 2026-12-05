/**
 * Reads what a tender's own text says about points system, CIDB grade and a
 * few common requirements, each with the verbatim passage and page it came
 * from. Pure and deterministic. It never guesses: when the text is ambiguous
 * or silent the answer is null / absent, and the user confirms in the document.
 */

export type PointsSystem = '80/20' | '90/10';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * The preference-point system THIS tender says applies.
 * 1) an explicit statement ("the (80/20) system shall be applicable"), ignoring
 *    "either the 90/10 or 80/20 ..." choices; 2) a stated value against R50 million;
 * 3) only when the text names exactly one of the two. Otherwise null.
 */
export function detectPointsSystem(text: string): { system: PointsSystem | null; basis: 'stated' | 'value' | 'mention' | null } {
  const flat = norm(text || '');
  const explicit = new Set<PointsSystem>();
  const re = /\(?\b(80\s*\/\s*20|90\s*\/\s*10)\b\)?\s*(?:price\s*\/\s*preference\s+points?\s*|preference\s+points?\s*)?(?:point\s+)?system\s+(?:shall|will|must|is|are)\s+(?:be\s+)?(?:applicable|applied|applies|apply|used)/gi;
  for (const m of flat.matchAll(re)) {
    const before = flat.slice(Math.max(0, m.index! - 14), m.index!);
    if (/\b(?:or|either|and)\s+(?:the\s+)?\(?$/i.test(before)) continue; // a choice between systems, not a decision
    explicit.add(m[1].replace(/\s+/g, '') as PointsSystem);
  }
  if (explicit.size === 1) return { system: Array.from(explicit)[0], basis: 'stated' };
  if (explicit.size > 1) return { system: null, basis: null };
  const value = flat.match(/estimated[^.]{0,80}?(not\s+(?:to\s+)?exceed|exceed(?:s)?)\s+R\s?50\s*(?:million|000\s*000)/i);
  if (value) return { system: /^not/i.test(value[1]) ? '80/20' : '90/10', basis: 'value' };
  const has8020 = /\b80\s*\/\s*20\b/.test(flat);
  const has9010 = /\b90\s*\/\s*10\b/.test(flat);
  if (has8020 !== has9010) return { system: has8020 ? '80/20' : '90/10', basis: 'mention' };
  return { system: null, basis: null };
}

const CIDB_CLASS = 'CE|GB|EB|ME|EP|SQ|SH|SK|SF|SO';

/** A CIDB grade like "6CE" or "3 EB", only when it sits next to CIDB wording. Never "2ND" or "8GB". */
export function detectCidbGrade(text: string): string | null {
  const src = text || '';
  const re = new RegExp(`\\b([1-9])\\s?(${CIDB_CLASS})\\b(\\s*PE)?`, 'g');
  for (const m of src.matchAll(re)) {
    const near = src.slice(Math.max(0, m.index! - 300), m.index! + 300);
    if (/CIDB|contractor\s+grading|construction\s+industry\s+development/i.test(near)) {
      return `${m[1]}${m[2]}${m[3] ? ' PE' : ''}`;
    }
  }
  return null;
}

export interface ExtraRequirement {
  key: 'municipal' | 'functionality' | 'validity' | 'insurance' | 'forms';
  label: string;
  /** Short plain fact, e.g. "120 days" or the form names. */
  detail?: string;
  /** Verbatim passage (whitespace collapsed). */
  quote: string;
  page?: number;
}

interface Sentence { text: string; page?: number }

const PAGE_MARKER = /^\s*--\s*(\d+)\s+of\s+\d+\s*--\s*$/;
const PAGE_ANY = /^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/m;
const MAX_QUOTE = 320;

function sentences(text: string): Sentence[] {
  let page: number | undefined = PAGE_ANY.test(text || '') ? 1 : undefined; // "-- N of M --" is a page footer
  let buf = '';
  const marks: { at: number; page?: number }[] = [];
  for (const line of (text || '').split('\n')) {
    const pm = PAGE_MARKER.exec(line);
    if (pm) { page = Number(pm[1]) + 1; continue; }
    const t = line.trim();
    if (!t) continue;
    marks.push({ at: buf.length, page });
    buf += t + ' ';
  }
  const pageAt = (i: number) => {
    let p: number | undefined;
    for (const m of marks) { if (m.at <= i) p = m.page; else break; }
    return p;
  };
  const out: Sentence[] = [];
  let start = 0;
  const split = /(?<=[.;:])\s+(?=[A-Z0-9(\u201c"\u2022\u27a2])/g;
  for (const m of buf.matchAll(split)) {
    const s = buf.slice(start, m.index!).trim();
    if (s) out.push({ text: s, page: pageAt(start) });
    start = m.index! + m[0].length;
  }
  const last = buf.slice(start).trim();
  if (last) out.push({ text: last, page: pageAt(start) });
  return out;
}

function clip(s: string, re: RegExp): string {
  const t = norm(s);
  if (t.length <= MAX_QUOTE) return t;
  const at = Math.max(0, t.search(re));
  let a = Math.max(0, at - 100);
  const b = Math.min(t.length, a + MAX_QUOTE);
  a = Math.max(0, b - MAX_QUOTE);
  return `${a > 0 ? '... ' : ''}${t.slice(a, b)}${b < t.length ? ' ...' : ''}`;
}

function pick(sents: Sentence[], must: RegExp, prefer?: RegExp, reject?: RegExp): Sentence | undefined {
  const hits = sents.filter(s => must.test(s.text) && !(reject && reject.test(s.text)));
  return (prefer && hits.find(s => prefer.test(s.text))) || hits[0];
}

export function findExtraRequirements(text: string): ExtraRequirement[] {
  const sents = sentences(text);
  const out: ExtraRequirement[] = [];

  const mun = pick(sents, /municipal\s+(?:accounts?|rates)/i, /(not older than|non-submission|arrears?|owed|must submit|shall submit)/i, /^(?:\d+\.?\s*)?FORM\s+[\u201c"A-Z]/);
  if (mun) out.push({ key: 'municipal', label: 'Municipal account declaration or proof', quote: clip(mun.text, /municipal/i), page: mun.page });

  const fn = pick(sents, /functionality/i, /(threshold\s*\d|minimum score for functionality|minimum[^.]{0,40}\d)/i, /\bmeans\b/i) || undefined;
  if (fn) {
    const num = fn.text.match(/minimum[^.]{0,60}?(\d{2,3})\s*(%|points|percent)/i);
    const thr = fn.text.match(/threshold\s*(\d{2,3})\s*%/i);
    const na = /minimum score for functionality\s+not applicable/i.test(fn.text);
    out.push({
      key: 'functionality',
      label: 'Functionality evaluation',
      detail: thr ? `threshold ${thr[1]}%` : num ? `minimum ${num[1]}${num[2] === '%' ? '%' : ' points'}` : na ? 'not applicable per this passage' : 'no minimum score stated in this passage',
      quote: clip(fn.text, /functionality/i),
      page: fn.page
    });
  }

  const val = pick(
    sents,
    /(\d{2,3})\s*(?:calendar\s*)?days|(\d{1,2})\s*weeks/i,
    /closing/i,
    /bond|guarantee|surety|insurance|extension|price adjust|working days|payment|invoice/i
  );
  if (val && /(valid|hold\s+good|binding|remain\s+open|validity)/i.test(val.text) && /\b(tender|bid|offer)s?\b/i.test(val.text)) {
    const d = val.text.match(/(\d{2,3})\s*(?:calendar\s*)?days/i);
    const w = val.text.match(/(\d{1,2})\s*weeks/i);
    out.push({ key: 'validity', label: 'Bid validity period', detail: d ? `${d[1]} days` : w ? `${w[1]} weeks` : undefined, quote: clip(val.text, /valid|hold\s+good|binding/i), page: val.page });
  }

  const ins = pick(sents, /insurance/i, /(must|shall|required|proof|prescribed|minimum|public liability|indemnity|policy)/i, /unemployment insurance|insurance act|insurance fund/i);
  if (ins && /(must|shall|required|proof|prescribed|minimum|public liability|indemnity|policy)/i.test(ins.text)) {
    out.push({ key: 'insurance', label: 'Insurance', quote: clip(ins.text, /insurance/i), page: ins.page });
  }

  // Forms list: "FORM "G" - Declaration ..." lines, plus any SBD forms named.
  const formLines: { line: string; page?: number; name: string }[] = [];
  let page: number | undefined = PAGE_ANY.test(text || '') ? 1 : undefined;
  for (const raw of (text || '').split('\n')) {
    const pm = PAGE_MARKER.exec(raw);
    if (pm) { page = Number(pm[1]) + 1; continue; }
    const m = raw.match(/^\s*\d+\.?\s+FORM\s+[\u201c"]?([A-Z0-9])(?![A-Za-z])[\u201d"]?\s*[-\u2013]?\s*(.{3,80})$/);
    if (m) formLines.push({ line: norm(raw), page, name: `Form ${m[1]}` });
  }
  const sbd = Array.from(new Set(Array.from((text || '').matchAll(/\bSBD\s*(\d(?:\.\d)?)\b/g)).map(m => `SBD ${m[1]}`)));
  if (formLines.length >= 3) {
    const names = Array.from(new Set(formLines.map(f => f.name)));
    out.push({ key: 'forms', label: 'Forms to return', detail: names.slice(0, 20).join(', '), quote: formLines.slice(0, 3).map(f => f.line).join(' | '), page: formLines[0].page });
  } else if (sbd.length) {
    const first = sents.find(s => /\bSBD\s*\d/.test(s.text));
    out.push({ key: 'forms', label: 'Forms to return', detail: sbd.slice(0, 14).join(', '), quote: first ? clip(first.text, /SBD/) : '', page: first?.page });
  }
  return out;
}
