/**
 * Tiny keyword search over fixture (or R2-sourced) pages.
 * @param {{ id: string, title: string, path: string, body: string }[]} pages
 * @param {string} query
 * @param {number} [limit]
 */
export function searchPages(pages, query, limit = 20) {
  const terms = String(query || "")
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1);
  if (!terms.length) return [];

  const scored = [];
  for (const page of pages) {
    const title = (page.title || "").toLowerCase();
    const body = (page.body || "").toLowerCase();
    const id = (page.id || "").toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (title.includes(term)) score += 8;
      if (id.includes(term)) score += 5;
      score += Math.min((body.split(term).length - 1), 20);
    }
    if (score <= 0) continue;
    const idx = body.indexOf(terms[0]);
    let snippet = page.body.slice(0, 180);
    if (idx >= 0) {
      const start = Math.max(0, idx - 60);
      const end = Math.min(page.body.length, idx + 120);
      snippet =
        (start > 0 ? "…" : "") +
        page.body.slice(start, end).replace(/\s+/g, " ").trim() +
        (end < page.body.length ? "…" : "");
    }
    scored.push({
      id: page.id,
      title: page.title,
      path: page.path,
      score,
      snippet,
    });
  }

  return scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit);
}
