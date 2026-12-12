/**
 * Minimal token-budgeted search over markdown pages
 * (standalone copy until @tdl/brain-core is available).
 */

/** Rough token estimate: ~4 chars per token. */
export function estimateTokens(text) {
  return Math.ceil(String(text ?? "").length / 4);
}

/**
 * @typedef {{ id: string, title: string, path: string, body: string, mtime?: string }} BrainPage
 * @typedef {{ id: string, title: string, path: string, score: number, snippet: string, tokens: number }} SearchHit
 */

/**
 * Score a page against a query (simple keyword overlap + title boost).
 * @param {BrainPage} page
 * @param {string} query
 */
export function scorePage(page, query) {
  const terms = String(query)
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1);
  if (!terms.length) return 0;

  const title = (page.title || "").toLowerCase();
  const body = (page.body || "").toLowerCase();
  const id = (page.id || "").toLowerCase();

  let score = 0;
  for (const term of terms) {
    if (title.includes(term)) score += 8;
    if (id.includes(term)) score += 5;
    const matches = body.split(term).length - 1;
    score += Math.min(matches, 20);
  }
  return score;
}

/**
 * Build a short snippet around the first matching term.
 * @param {string} body
 * @param {string} query
 * @param {number} [radius]
 */
export function makeSnippet(body, query, radius = 140) {
  const lower = body.toLowerCase();
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 1);
  let idx = -1;
  for (const term of terms) {
    idx = lower.indexOf(term);
    if (idx >= 0) break;
  }
  if (idx < 0) {
    return body.slice(0, radius * 2).trim() + (body.length > radius * 2 ? "…" : "");
  }
  const start = Math.max(0, idx - radius);
  const end = Math.min(body.length, idx + radius);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < body.length ? "…" : "";
  return prefix + body.slice(start, end).replace(/\s+/g, " ").trim() + suffix;
}

/**
 * Token-budgeted search: return hits until budget is exhausted.
 * @param {BrainPage[]} pages
 * @param {string} query
 * @param {{ tokenBudget?: number, limit?: number }} [opts]
 * @returns {{ hits: SearchHit[], tokensUsed: number, truncated: boolean }}
 */
export function searchPages(pages, query, opts = {}) {
  const tokenBudget = opts.tokenBudget ?? 4000;
  const limit = opts.limit ?? 20;

  const ranked = pages
    .map((page) => ({ page, score: scorePage(page, query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.page.id.localeCompare(b.page.id));

  /** @type {SearchHit[]} */
  const hits = [];
  let tokensUsed = 0;
  let truncated = false;

  for (const { page, score } of ranked) {
    if (hits.length >= limit) {
      truncated = true;
      break;
    }
    const snippet = makeSnippet(page.body, query);
    const payload = `# ${page.title}\n${snippet}`;
    const tokens = estimateTokens(payload);
    if (tokensUsed + tokens > tokenBudget && hits.length > 0) {
      truncated = true;
      break;
    }
    hits.push({
      id: page.id,
      title: page.title,
      path: page.path,
      score,
      snippet,
      tokens,
    });
    tokensUsed += tokens;
  }

  return { hits, tokensUsed, truncated };
}
