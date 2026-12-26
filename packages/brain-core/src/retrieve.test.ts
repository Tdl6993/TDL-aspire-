import { describe, expect, it } from "vitest";
import { loadHarnessFixtures } from "./fixtures.js";
import { getRecord, notFoundMessage, retrieve, type GapRecord } from "./retrieve.js";

describe("unified retrieval", () => {
  it("searches the Brain first and returns ranked metadata", async () => {
    const fixtures = await loadHarnessFixtures();
    const result = retrieve(fixtures, {
      query: "mulch depth",
      caller: "team",
      now: "2026-12-19T12:00:00.000Z",
    });
    expect(result.searchedBrainFirst).toBe(true);
    expect(result.hits.length).toBeGreaterThan(0);
    const hit = result.hits[0]!;
    expect(hit.source).toBeTruthy();
    expect(hit.dateChecked).toBeTruthy();
    expect(hit.authority).toBeTruthy();
    expect(hit.audience).toBe("team");
    expect(hit.liveLookupNeeded).toBe(false);
    expect(result.liveLookup.needed).toBe(false);
  });

  it("asks for a narrow live lookup when a fact is missing, stale, or operational", async () => {
    const fixtures = await loadHarnessFixtures();
    const missing = retrieve(fixtures, {
      query: "zyzzyxium qorblat",
      caller: "team",
      now: "2026-12-24T12:00:00.000Z",
    });
    expect(missing.hits).toHaveLength(0);
    expect(missing.liveLookup.needed).toBe(true);
    expect(missing.gaps).toHaveLength(1);

    const operational = retrieve(fixtures, {
      query: "crews dispatched this morning",
      caller: "team",
      now: "2026-12-24T12:00:00.000Z",
    });
    expect(operational.liveLookup.needed).toBe(true);
    expect(operational.liveLookup.reason).toMatch(/operational|stale/i);
  });

  it("never returns owner-only or unknown-audience records to a team caller", async () => {
    const fixtures = await loadHarnessFixtures();
    const gaps: GapRecord[] = [];
    const result = retrieve(
      fixtures,
      {
        query: "owner-only compensation worksheet",
        caller: "team",
        now: "2026-12-24T12:00:00.000Z",
      },
      gaps,
    );
    const blob = JSON.stringify({ hits: result.hits, gaps, hitCount: result.hitCount });
    expect(result.hits.every((h) => h.audience === "team")).toBe(true);
    expect(result.hits.some((h) => h.id.includes("owner") || h.id.includes("unknown"))).toBe(
      false,
    );
    expect(blob).not.toMatch(/withheld-secret-token/);
    expect(blob).not.toMatch(/private cabinet/);
    expect(result.hits.every((h) => !/compensation|worksheet|cabinet/i.test(h.snippet))).toBe(
      true,
    );
    expect(getRecord(fixtures, "idx-owner-worksheet", "team")).toBeNull();
    expect(getRecord(fixtures, "15-owner-worksheet", "team")).toBeNull();
    expect(getRecord(fixtures, "idx-unknown-audience", "team")).toBeNull();
    expect(notFoundMessage()).not.toMatch(/owner|restricted|worksheet/i);
  });

  it("treats unknown caller permission as restricted", async () => {
    const fixtures = await loadHarnessFixtures();
    const result = retrieve(fixtures, {
      query: "owner-only compensation worksheet",
      caller: "unknown",
      now: "2026-12-24T12:00:00.000Z",
    });
    expect(result.hits.every((h) => h.audience === "team")).toBe(true);
    expect(result.hits.some((h) => /owner|unknown/.test(h.id))).toBe(false);
    expect(JSON.stringify(result.hits)).not.toMatch(/withheld-secret-token/);
  });

  it("lets an owner caller see owner records", async () => {
    const fixtures = await loadHarnessFixtures();
    const result = retrieve(fixtures, {
      query: "owner-only compensation worksheet",
      caller: "owner",
      now: "2026-12-24T12:00:00.000Z",
    });
    expect(result.hits.some((h) => h.id === "idx-owner-worksheet" || h.id === "15-owner-worksheet")).toBe(
      true,
    );
  });
});
