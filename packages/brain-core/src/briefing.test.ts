import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildBriefing } from "./briefing.js";
import { loadPages } from "./search.js";

const fixturesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/pages",
);

describe("buildBriefing", () => {
  it("builds Apex-style briefing with as_of from sources", async () => {
    const pages = await loadPages(fixturesDir);
    const briefing = buildBriefing(pages, [], []);
    expect(briefing.say.length).toBeGreaterThan(0);
    expect(briefing.as_of).toMatch(/2026-03-15/);
    expect(briefing.open_commitments.length).toBeGreaterThan(0);
    expect(briefing.search_tips.length).toBeGreaterThan(0);
    expect(briefing.important_topics.length).toBeGreaterThan(0);
  });
});
