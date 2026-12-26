// Deterministic, model-agnostic token estimator.
// Approximates BPE behaviour: words are split into <=4-char pieces, digit runs into
// <=3-digit pieces, each punctuation/symbol char is a token, newlines are tokens.
const TOKEN_RE = /[A-Za-z]+|\d+|\n|[^\sA-Za-z\d]/g;

export function countTokens(text: string): number {
  let n = 0;
  const m = text.match(TOKEN_RE);
  if (!m) return 0;
  for (const t of m) {
    const c = t.charCodeAt(0);
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) n += Math.ceil(t.length / 4);
    else if (c >= 48 && c <= 57) n += Math.ceil(t.length / 3);
    else n += 1;
  }
  return n;
}

/** Truncate text to at most `max` tokens by binary search over character offsets. */
export function truncateToTokens(text: string, max: number): string {
  if (max <= 0) return "";
  if (countTokens(text) <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (countTokens(text.slice(0, mid)) <= max) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo);
}
