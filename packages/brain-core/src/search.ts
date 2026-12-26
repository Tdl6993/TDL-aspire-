import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parseFrontMatter } from "./audience.js";
import {
  buildSnippet,
  CHARS_PER_TOKEN,
  estimateTokens,
  scoreText,
  tokenize,
} from "./score.js";
import type { BrainPage, SearchHit, SearchOptions } from "./types.js";

export { estimateTokens };

function pageIdFromRelative(rel: string): string {
  return rel.replace(/\\/g, "/").replace(/\.md$/i, "");
}

function titleFromMarkdown(body: string, fallback: string): string {
  const h1 = body.match(/^#\s+(.+)$/m);
  if (h1?.[1]) return h1[1].trim();
  return fallback;
}

function extractHeadings(body: string): string[] {
  const headings: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const m = line.match(/^#{1,6}\s+(.+)$/);
    if (m?.[1]) headings.push(m[1].trim());
  }
  return headings;
}

function inferKind(id: string, body: string): string | undefined {
  const front = body.match(/^---\s*\n([\s\S]*?)\n---/);
  if (front?.[1]) {
    const kindLine = front[1].match(/^kind:\s*["']?([\w-]+)["']?/m);
    if (kindLine?.[1]) return kindLine[1];
  }
  if (/decision/i.test(id)) return "decision";
  if (/sop/i.test(id)) return "document";
  if (/meeting/i.test(id)) return "meeting";
  if (/start-here|sources|index/i.test(id)) return "document";
  return undefined;
}

/**
 * Load all markdown pages under a directory (non-recursive by default depth 1,
 * recursive for nested folders).
 */
export async function loadPages(dir: string): Promise<BrainPage[]> {
  const pages: BrainPage[] = [];

  async function walk(current: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
      const body = await readFile(full, "utf8");
      const rel = path.relative(dir, full);
      const id = pageIdFromRelative(rel);
      const parsed = parseFrontMatter(body);
      const title = titleFromMarkdown(parsed.content || body, id);
      let updatedAt: string | undefined;
      try {
        const s = await stat(full);
        updatedAt = s.mtime.toISOString();
      } catch {
        /* ignore */
      }
      pages.push({
        id,
        title,
        path: full,
        kind: parsed.attrs.kind || inferKind(id, body),
        body,
        headings: extractHeadings(parsed.content || body),
        updatedAt,
        audience: parsed.attrs.audience,
        authority: parsed.attrs.authority,
        checkedAt: parsed.attrs.checkedAt ?? parsed.attrs.checked_at ?? null,
        source: parsed.attrs.source,
        operational: parsed.attrs.operational === "true" || parsed.attrs.kind === "operational",
        tokens: estimateTokens(body),
      });
    }
  }

  await walk(dir);
  return pages.sort((a, b) => a.id.localeCompare(b.id));
}

function scorePage(page: BrainPage, tokens: string[]): number {
  return scoreText({ id: page.id, title: page.title, body: page.body }, tokens);
}

/**
 * Keyword search with simple scoring. Truncates snippets so total returned
 * content stays under tokenBudget (~4 chars per token).
 */
export function searchPages(pages: BrainPage[], options: SearchOptions): SearchHit[] {
  const tokens = tokenize(options.query ?? "");
  const limit = options.limit ?? 10;
  const tokenBudget = options.tokenBudget ?? 800;
  const kinds = options.kinds?.map((k) => k.toLowerCase());

  let candidates = pages;
  if (kinds && kinds.length > 0) {
    candidates = pages.filter((p) =>
      p.kind ? kinds.includes(String(p.kind).toLowerCase()) : false,
    );
  }

  const scored = candidates
    .map((page) => ({ page, score: scorePage(page, tokens) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.page.id.localeCompare(b.page.id))
    .slice(0, limit);

  const hits: SearchHit[] = [];
  let remainingChars = tokenBudget * CHARS_PER_TOKEN;

  for (const { page, score } of scored) {
    if (remainingChars <= 0) break;
    const snippetBudget = Math.min(remainingChars, Math.max(80, Math.floor(remainingChars / Math.max(1, scored.length - hits.length))));
    const snippet = buildSnippet(page.body, tokens, snippetBudget);
    const used = snippet.length;
    remainingChars -= used;
    hits.push({
      pageId: page.id,
      title: page.title,
      path: page.path,
      score,
      snippet,
      kind: page.kind,
    });
  }

  return hits;
}
