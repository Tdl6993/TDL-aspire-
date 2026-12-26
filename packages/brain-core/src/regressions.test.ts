import { describe, expect, it } from "vitest";
import { MemoryStorage } from "./storage/memory.js";
import {
  loadLatestRelease,
  publishAccessState,
  publishRelease,
  rollbackRelease,
} from "./releases/protocol.js";
import type { IndexEntry } from "./releases/types.js";
import {
  acceptBatch,
  assertReplayAllowed,
  checkUncertain,
  emptyLedger,
  ledgerCounts,
  markExcluded,
  markPersisted,
  markUnresolved,
} from "./ledger.js";
import { retrieve } from "./retrieve.js";
import { renderReviewArtifact, renderSearchArtifact } from "./releases/artifacts.js";
import { bytesToUtf8 } from "./storage/hash.js";

function entry(id: string, body: string, extra: Partial<IndexEntry> = {}): IndexEntry {
  return {
    id,
    title: id,
    body,
    source: extra.source ?? `index:${id}`,
    checkedAt: extra.checkedAt ?? "2026-12-18T12:00:00.000Z",
    authority: "approved",
    audience: extra.audience ?? "team",
    kind: extra.kind ?? "document",
    revision: extra.revision ?? 1,
    proof: extra.proof ?? "verified",
    ...extra,
  };
}

describe("regression: pinned base version", () => {
  it("rejects a stale expectedBaseVersion on same-id conflict and keeps A=two", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("A", "one")]);
    await publishRelease(store, [entry("A", "two", { baseRevision: 1 })]);

    await expect(
      publishRelease(store, [entry("A", "one", { baseRevision: 1 })], {
        expectedBaseVersion: 1,
      }),
    ).rejects.toMatchObject({ code: "STALE_BASE" });

    const latest = await loadLatestRelease(store);
    expect(latest?.manifest.version).toBe(2);
    expect(latest?.entries.find((e) => e.id === "A")?.body).toBe("two");
  });
});

describe("regression: ledger admission and uncertain checks", () => {
  it("dedupes a second acceptBatch of the same id before disposition", () => {
    const state = emptyLedger();
    const now = "2026-12-24T15:00:00.000Z";
    const first = acceptBatch(state, ["orig-dup"], now);
    const second = acceptBatch(state, ["orig-dup"], now);
    expect(first.accepted).toEqual(["orig-dup"]);
    expect(second.accepted).toEqual([]);
    expect(second.skippedDuplicate).toEqual(["orig-dup"]);
    expect(Object.keys(state.originals)).toEqual(["orig-dup"]);
    expect(state.dailyAccepted["2026-12-24"]).toEqual(["orig-dup"]);
  });

  it("keeps an uncertain item held when checkUncertain gets an empty observation", () => {
    const state = emptyLedger();
    const now = "2026-12-24T15:00:00.000Z";
    acceptBatch(state, ["maybe"], now);
    state.originals.maybe!.status = "in_flight";
    checkUncertain(state, "maybe", {}, now);
    expect(state.originals.maybe?.unresolved || state.originals.maybe?.status === "in_flight").toBe(
      true,
    );
    expect(() => assertReplayAllowed(state, "maybe")).toThrow(/must be checked/);
  });
});

describe("regression: terminal outcomes and daily limit", () => {
  it("refuses a second terminal outcome on the same original", () => {
    const state = emptyLedger();
    const now = "2026-12-24T15:00:00.000Z";
    acceptBatch(state, ["one"], now);
    markPersisted(state, "one", now);
    expect(() => markExcluded(state, "one", now)).toThrow(/terminal outcome/);
    expect(() => markUnresolved(state, "one", now)).toThrow(/terminal outcome/);
    const counts = ledgerCounts(state);
    expect(counts.persisted).toBe(1);
    expect(counts.excluded).toBeNull();
    expect(state.originals.one?.persisted).toBe(true);
    expect(state.originals.one?.excluded).toBe(false);
  });

  it("rejects a 999+2 batch atomically without leaving a partial admission", () => {
    const state = emptyLedger();
    const now = "2026-12-24T16:00:00.000Z";
    for (let i = 0; i < 999; i += 20) {
      const batch = Array.from({ length: Math.min(20, 999 - i) }, (_, n) => `old-${i + n}`);
      acceptBatch(state, batch, now);
    }
    expect(Object.keys(state.originals)).toHaveLength(999);
    expect(state.dailyAccepted["2026-12-24"]).toHaveLength(999);

    expect(() => acceptBatch(state, ["new-a", "new-b"], now)).toThrow(/daily unique original limit/);
    expect(Object.keys(state.originals)).toHaveLength(999);
    expect(state.dailyAccepted["2026-12-24"]).toHaveLength(999);
    expect(state.originals["new-a"]).toBeUndefined();
    expect(state.originals["new-b"]).toBeUndefined();
  });
});

describe("regression: manifest binding, rollback access, freshness", () => {
  it("binds search and review artifacts to the same verified manifest release", async () => {
    const store = new MemoryStorage();
    const published = await publishRelease(store, [entry("bind", "bound fact")]);
    const latest = await loadLatestRelease(store);
    expect(latest?.manifest.search.sha256).toBe(published.release.manifest.search.sha256);
    expect(latest?.manifest.review.sha256).toBe(published.release.manifest.review.sha256);

    const search = JSON.parse(bytesToUtf8(await store.read(latest!.manifest.search.name)));
    const review = JSON.parse(bytesToUtf8(await store.read(latest!.manifest.review.name)));
    expect(search).toEqual(renderSearchArtifact(published.release.entries));
    expect(review.entries.map((e: { id: string }) => e.id)).toEqual(
      renderReviewArtifact(published.release.entries).entries.map((e) => e.id),
    );
  });

  it("rechecks current deletion and access state after rollback", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("keep", "visible"), entry("gone", "later deleted")]);
    await publishRelease(store, [entry("extra", "second release")]);
    await publishAccessState(store, {
      deletedIds: ["gone"],
      revokedIds: ["keep"],
      proofs: { keep: "verified", gone: "verified", extra: "verified" },
    });

    const rolled = await rollbackRelease(store, 1);
    expect(rolled.manifest.kind).toBe("rollback");
    expect(rolled.entries.some((e) => e.id === "gone")).toBe(false);
    const kept = rolled.entries.find((e) => e.id === "keep");
    expect(kept?.accessRevoked).toBe(true);
    expect(kept?.audience).toBe("unknown");

    const search = retrieve(
      { entries: rolled.entries },
      { query: "visible", caller: "team", now: "2026-12-18T18:00:00.000Z" },
    );
    expect(search.hits).toHaveLength(0);
  });

  it("treats missing proof as unknown and withholds the record", () => {
    const result = retrieve(
      {
        entries: [
          entry("no-proof", "secret missing proof", { proof: "unknown", audience: "team" }),
        ],
      },
      { query: "secret missing proof", caller: "owner", now: "2026-12-18T18:00:00.000Z" },
    );
    expect(result.hits).toHaveLength(0);
    expect(result.hitCount).toBe(0);
  });

  it("caps daily source reports at 36 hours and requires live verification after that", () => {
    const fresh = retrieve(
      {
        reports: [
          {
            id: "daily-desk",
            title: "Daily desk",
            path: "daily-desk.md",
            body: "Daily desk note about mulch staging.",
            source: "report:daily-desk",
            checkedAt: "2026-12-18T12:00:00.000Z",
            authority: "approved",
            audience: "team",
            proof: "verified",
            daily: true,
          },
        ],
      },
      { query: "mulch staging", caller: "team", now: "2026-12-19T23:00:00.000Z" },
    );
    expect(fresh.hits[0]?.current).toBe(true);
    expect(fresh.liveLookup.needed).toBe(false);

    const expired = retrieve(
      {
        reports: [
          {
            id: "daily-desk",
            title: "Daily desk",
            path: "daily-desk.md",
            body: "Daily desk note about mulch staging.",
            source: "report:daily-desk",
            checkedAt: "2026-12-18T12:00:00.000Z",
            authority: "approved",
            audience: "team",
            proof: "verified",
            daily: true,
          },
        ],
      },
      { query: "mulch staging", caller: "team", now: "2026-12-20T01:00:00.000Z" },
    );
    expect(expired.hits[0]?.current).toBe(false);
    expect(expired.liveLookup.needed).toBe(true);
    expect(expired.liveLookup.reason).toMatch(/36-hour/);
  });
});
