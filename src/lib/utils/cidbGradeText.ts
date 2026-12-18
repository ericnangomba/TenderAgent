/** Keep grading evidence separate from the bidder's eligibility decision. */
const TOKEN = String.raw`\b([1-9])\s?(CE|EE|GB|ME|EB|EP|S[A-Q])(?:(?:\s*\/\s*|\s*)PE)?\b`;
type GradingLogic = 'single' | 'any' | 'all' | 'review';

export function cidbTokens(text: string): RegExpMatchArray[] {
  return [...text.matchAll(new RegExp(TOKEN, 'gi'))];
}

function canonical(token: RegExpMatchArray): string {
  return `${token[1]}${token[2].toUpperCase()}${/PE$/i.test(token[0]) ? ' PE' : ''}`;
}

export function cidbGradingLogic(text: string, tokens = cidbTokens(text)): GradingLogic {
  if (tokens.length < 2) return 'single';
  const between = tokens.slice(1).map((token, i) => {
    const before = tokens[i];
    return text.slice(before.index! + before[0].length, token.index);
  });
  if (new Set(tokens.map(token => token[2].toUpperCase())).size === 1 &&
      between.every(part => /^[\s()]*or[\s()]+$/i.test(part))) return 'any';
  if (tokens.every(token => !/PE$/i.test(token[0])) &&
      between.every(part => /^\s+and\s+$/i.test(part))) return 'all';
  return 'review';
}

/** Preserve clear conjunctions/alternatives; a semicolon denotes ambiguous terms. */
export function cidbCandidateText(text: string, tokens = cidbTokens(text)): string | undefined {
  if (!tokens.length) return undefined;
  const grades = [...new Set(tokens.map(canonical))];
  const logic = cidbGradingLogic(text, tokens);
  return grades.join(logic === 'all' ? ' and ' : logic === 'any' ? ' or ' : '; ');
}

/** Neither a summary nor a stale one-grade record may narrow multi-grade evidence. */
export function preserveCidbEvidence(
  preferred: string | undefined | null,
  other: string | undefined | null,
): string | undefined {
  if (!preferred?.trim()) return other?.trim() || undefined;
  if (!other?.trim()) return preferred;
  const a = [...new Set(cidbTokens(preferred).map(canonical))];
  const b = [...new Set(cidbTokens(other).map(canonical))];
  // Only supplement an established grade with evidence of additional terms.
  // If both sources contain different terms, do not guess their relationship.
  if (!b.length) return preferred;
  if (b.every(token => a.includes(token))) {
    if (a.length > 1 && a.every(token => b.includes(token)) &&
        cidbGradingLogic(preferred) !== cidbGradingLogic(other)) return a.join('; ');
    return preferred;
  }
  if (a.every(token => b.includes(token))) return other;
  return [...new Set([...a, ...b])].join('; ');
}
