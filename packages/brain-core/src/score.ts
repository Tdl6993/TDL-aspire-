/** Shared keyword scoring used by page search and Brain retrieval. */

export const CHARS_PER_TOKEN = 4;

export function estimateTokens(text: string): number {
  return Math.ceil((text?.length ?? 0) / CHARS_PER_TOKEN);
}

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "that",
  "this",
  "with",
  "from",
  "what",
  "when",
  "where",
  "which",
  "did",
  "does",
  "are",
  "was",
  "were",
  "only",
  "before",
  "after",
  "into",
  "about",
]);

export function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export function scoreText(
  fields: { id: string; title: string; body: string },
  tokens: string[],
): number {
  if (tokens.length === 0) return 0;
  const hayTitle = fields.title.toLowerCase();
  const hayId = fields.id.toLowerCase();
  const hayBody = fields.body.toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (hayId === token) score += 12;
    else if (hayId.includes(token)) score += 8;
    if (hayTitle.includes(token)) score += 6;
    const bodyHits = hayBody.split(token).length - 1;
    if (bodyHits > 0) score += Math.min(4, bodyHits) + Math.min(3, bodyHits);
  }
  return score;
}

export function buildSnippet(body: string, tokens: string[], maxChars: number): string {
  if (maxChars <= 0) return "";
  const lower = body.toLowerCase();
  let bestIndex = 0;
  for (const token of tokens) {
    const idx = lower.indexOf(token);
    if (idx >= 0) {
      bestIndex = Math.max(0, idx - 40);
      break;
    }
  }
  const prefix = bestIndex > 0;
  const rawSlice = body.slice(bestIndex).replace(/\s+/g, " ").trim();
  let reserve = prefix ? 1 : 0;
  let coreBudget = Math.max(0, maxChars - reserve);
  let core = rawSlice.slice(0, coreBudget);
  const needsSuffix = core.length < rawSlice.length;
  if (needsSuffix) {
    reserve += 1;
    coreBudget = Math.max(0, maxChars - reserve);
    core = rawSlice.slice(0, coreBudget);
  }
  let snippet = `${prefix ? "…" : ""}${core}${needsSuffix ? "…" : ""}`;
  if (snippet.length > maxChars) snippet = snippet.slice(0, maxChars);
  return snippet;
}
