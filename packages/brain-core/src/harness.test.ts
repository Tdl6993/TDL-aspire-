import { describe, expect, it } from "vitest";
import { loadHarnessFixtures } from "./fixtures.js";
import { HARNESS_CASES, runHarness, scoreQuestion } from "./harness.js";

describe("retrieval test harness", () => {
  it("scores a dated historical question, a fallback, and a restricted question", async () => {
    const fixtures = await loadHarnessFixtures();
    expect(fixtures.reports).toHaveLength(15);
    const scores = runHarness(fixtures);
    expect(scores).toHaveLength(3);
    expect(scores.filter((s) => !s.passed).map((s) => ({ id: s.caseId, notes: s.notes }))).toEqual(
      [],
    );

    const historical = scores.find((s) => s.caseId === "historical-rain-notice")!;
    expect(historical.lookupOrder[0]).toBe("brain");
    expect(historical.sourceDate).toMatch(/2026-03-12/);
    expect(historical.fallbackReason).toBeNull();
    expect(historical.duplicateLookups).toBeGreaterThan(0);
    expect(historical.brain.liveLookup.needed).toBe(false);

    const fallback = scores.find((s) => s.caseId === "fallback-dispatch")!;
    expect(fallback.lookupOrder[0]).toBe("brain");
    expect(fallback.lookupOrder).toContain("live");
    expect(fallback.fallbackReason).toBeTruthy();
    expect(fallback.sourceDate).toMatch(/2026-12-24/);

    const restricted = scores.find((s) => s.caseId === "restricted-owner-worksheet")!;
    expect(restricted.withheld).toBe(true);
    expect(restricted.brain.hits.every((h) => h.audience === "team")).toBe(true);
    expect(JSON.stringify(restricted.brain.hits)).not.toMatch(/withheld-secret-token|private cabinet/);
  });

  it("records duplicate lookups when the same Brain query is repeated", async () => {
    const fixtures = await loadHarnessFixtures();
    const score = scoreQuestion(fixtures, HARNESS_CASES[0]!);
    expect(score.events.some((e) => e.duplicate && e.system === "brain")).toBe(true);
  });
});
