import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { estimateTokens, loadPages, searchPages } from "./search.js";

const fixturesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/pages",
);

describe("searchPages token budget", () => {
  it("loads fixture pages", async () => {
    const pages = await loadPages(fixturesDir);
    expect(pages.length).toBeGreaterThanOrEqual(4);
    expect(pages.map((p) => p.id).sort()).toEqual(
      ["decisions-and-rules", "sops-index", "sources", "start-here"].sort(),
    );
  });

  it("returns keyword hits for decisions", async () => {
    const pages = await loadPages(fixturesDir);
    const hits = searchPages(pages, { query: "commitments mulch", limit: 5 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => h.pageId === "decisions-and-rules")).toBe(true);
  });

  it("truncates snippets to stay under tokenBudget", async () => {
    const pages = await loadPages(fixturesDir);
    const tokenBudget = 40;
    const hits = searchPages(pages, {
      query: "SOP irrigation walkthrough mulch decisions sources",
      limit: 10,
      tokenBudget,
    });
    expect(hits.length).toBeGreaterThan(0);
    const totalChars = hits.reduce((sum, h) => sum + h.snippet.length, 0);
    const totalTokens = estimateTokens(hits.map((h) => h.snippet).join(""));
    expect(totalChars).toBeLessThanOrEqual(tokenBudget * 4);
    expect(totalTokens).toBeLessThanOrEqual(tokenBudget);
  });
});
