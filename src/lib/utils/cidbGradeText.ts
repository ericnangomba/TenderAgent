/** Tokenise grade evidence without interpreting CIDB eligibility or bidder conditions. */
export const CIDB_TOKEN_SOURCE = String.raw`\b([1-9])\s?(CE|EE|GB|ME|EB|EP|S[A-Q])(?:(?:\s*/\s*|\s*)PE)?\b`;

export function cidbTokens(text: string): RegExpMatchArray[] {
  return [...text.matchAll(new RegExp(CIDB_TOKEN_SOURCE, 'gi'))];
}

export function cidbCanonical(token: RegExpMatchArray): string {
  const pe = /PE$/i.test(token[0]);
  return `${token[1]}${token[2].toUpperCase()}${pe ? ' PE' : ''}`;
}

/** Keep every distinct candidate. A semicolon marks terms we have not parsed as an OR. */
export function cidbCandidateText(tokens: RegExpMatchArray[]): string | undefined {
  const grades = [...new Set(tokens.map(cidbCanonical))];
  return grades.length ? grades.join('; ') : undefined;
}

/** Only a single grade or an explicit same-class OR can be checked automatically. */
export function cidbNeedsManualLogic(text: string): boolean {
  const tokens = cidbTokens(text);
  if (tokens.length < 2) return false;
  if (new Set(tokens.map(token => token[2].toUpperCase())).size > 1) return true;
  return tokens.slice(1).some((token, i) => {
    const before = tokens[i];
    const between = text.slice(before.index! + before[0].length, token.index);
    return !/^[\s()]*or[\s()]+$/i.test(between);
  });
}
