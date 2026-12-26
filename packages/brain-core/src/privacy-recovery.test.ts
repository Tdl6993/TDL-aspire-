import { describe, expect, it } from "vitest";
import { MemoryStorage } from "./storage/memory.js";
import {
  loadLatestRelease,
  mergeEntries,
  publishAccessState,
  publishRelease,
  rollbackRelease,
} from "./releases/protocol.js";
import { applyAccessOverlay, currentEntries } from "./releases/access.js";
import type { IndexEntry } from "./releases/types.js";
import { retrieve } from "./retrieve.js";
import {
  acceptBatch,
  checkUncertain,
  emptyLedger,
  ledgerCounts,
  markInFlight,
} from "./ledger.js";

function entry(id: string, extra: Partial<IndexEntry> = {}): IndexEntry {
  return {
    id,
    title: id,
    body: extra.body ?? `${id} fictional fact`,
    source: `index:${id}`,
    checkedAt: extra.checkedAt ?? "2026-12-18T12:00:00.000Z",
    authority: "approved",
    audience: extra.audience ?? "team",
    kind: "document",
    revision: extra.revision ?? 1,
    proof: extra.proof ?? "verified",
    ...extra,
  };
}

describe("privacy-preserving recovery", () => {
  it("rejects rollback that would restore a wider audience", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("note", { audience: "team", body: "team copy" })]);
    await publishRelease(store, [
      entry("note", { audience: "owner", body: "owner copy", baseRevision: 1 }),
    ]);
    await expect(rollbackRelease(store, 1)).rejects.toMatchObject({ code: "INVALID" });
    const latest = await loadLatestRelease(store);
    expect(latest?.entries[0]?.audience).toBe("owner");
    const team = retrieve(
      { entries: latest?.entries },
      { query: "owner copy", caller: "team", now: "2026-12-18T18:00:00.000Z" },
    );
    expect(team.hits).toHaveLength(0);
  });

  it("fails closed when the newest search, review, or index file is damaged", async () => {
    for (const kind of ["search", "review", "index"] as const) {
      const store = new MemoryStorage();
      await publishRelease(store, [entry("open", { body: "wide team fact" })]);
      const narrowed = await publishRelease(store, [
        entry("open", { audience: "owner", body: "narrow owner fact", baseRevision: 1 }),
      ]);
      const name = narrowed.release.manifest[kind].name;
      store.corruptForTest(name, new TextEncoder().encode("{damaged"));
      await expect(loadLatestRelease(store)).rejects.toMatchObject({ code: "VERIFY_FAILED" });
    }
  });

  it("stops when the manifest listing lags beyond the 32-version check", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("seed")]);
    for (let i = 0; i < 33; i++) {
      await publishRelease(store, [entry(`n${i}`)]);
    }
    store.inject([{ at: "list", mode: "stale", hideNewest: 33 }]);
    await expect(loadLatestRelease(store)).rejects.toMatchObject({ code: "VERIFY_FAILED" });
  });

  it("validates permission updates before writing", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("perm")]);
    await expect(
      publishAccessState(store, {
        deletedIds: ["perm"],
        revokedIds: [],
        proofs: { perm: "maybe" as "verified" },
      }),
    ).rejects.toMatchObject({ code: "ACCESS_STATE_INVALID" });
    expect(await store.list("access/")).toHaveLength(0);
  });
});

describe("merge freshness and batch identity", () => {
  it("applies freshness and operational changes", () => {
    const previous = [entry("fresh", { checkedAt: "2026-12-18T12:00:00.000Z", operational: false })];
    const merged = mergeEntries(previous, [
      entry("fresh", {
        checkedAt: "2026-12-19T12:00:00.000Z",
        operational: true,
        baseRevision: 1,
      }),
    ]);
    expect(merged.entries[0]?.checkedAt).toBe("2026-12-19T12:00:00.000Z");
    expect(merged.entries[0]?.operational).toBe(true);
  });

  it("applies identical copies once and rejects conflicting versions of one id", () => {
    const same = mergeEntries([], [entry("dup", { body: "same" }), entry("dup", { body: "same" })]);
    expect(same.entries).toHaveLength(1);
    expect(() =>
      mergeEntries([], [entry("dup", { body: "one" }), entry("dup", { body: "two" })]),
    ).toThrow(/conflicting versions/);
  });
});

describe("retrieval timestamp checks", () => {
  it("requires a source check for future or ambiguous timestamps", () => {
    const future = retrieve(
      { entries: [entry("clock", { checkedAt: "2026-12-26T18:00:00.000Z", body: "clock fact" })] },
      { query: "clock fact", caller: "team", now: "2026-12-26T12:00:00.000Z" },
    );
    expect(future.hits[0]?.current).toBe(false);
    expect(future.liveLookup.reason).toMatch(/future/);

    const ambiguous = retrieve(
      { entries: [entry("day", { checkedAt: "2026-12-18", body: "day fact" })] },
      { query: "day fact", caller: "team", now: "2026-12-26T12:00:00.000Z" },
    );
    expect(ambiguous.hits[0]?.current).toBe(false);
    expect(ambiguous.liveLookup.reason).toMatch(/ambiguous/);
  });
});

describe("ledger interrupted save and out-of-order evidence", () => {
  it("counts an interrupted save once as unresolved until verified", () => {
    const state = emptyLedger();
    const now = "2026-12-26T15:00:00.000Z";
    acceptBatch(state, ["save-1"], now);
    markInFlight(state, "save-1", now);
    expect(ledgerCounts(state).unresolved).toBe(1);
    expect(ledgerCounts(state).persisted).toBeNull();
    checkUncertain(state, "save-1", {}, now);
    expect(ledgerCounts(state).unresolved).toBe(1);
    checkUncertain(
      state,
      "save-1",
      { verifiedReadback: true, disposition: "persisted", attempt: 1 },
      now,
    );
    expect(ledgerCounts(state).persisted).toBe(1);
    expect(ledgerCounts(state).unresolved).toBe(0);
  });

  it("rejects out-of-order evidence and keeps attempt and daily limits", () => {
    const state = emptyLedger();
    const now = "2026-12-26T15:00:00.000Z";
    acceptBatch(state, ["order-1"], now);
    markInFlight(state, "order-1", now);
    checkUncertain(
      state,
      "order-1",
      { verifiedReadback: true, disposition: "absent", attempt: 1 },
      now,
    );
    markInFlight(state, "order-1", now);
    const before = JSON.stringify(state);
    expect(() =>
      checkUncertain(
        state,
        "order-1",
        { verifiedReadback: true, disposition: "persisted", attempt: 1 },
        now,
      ),
    ).toThrow(/current attempt/);
    expect(JSON.stringify(state)).toBe(before);
    expect(state.originals["order-1"]?.attempt).toBe(2);
    expect(state.dailyAccepted["2026-12-26"]).toEqual(["order-1"]);
  });
});

describe("current source and access evidence", () => {
  it("does not restore an unverified revision from an earlier positive access record", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("lilac")]);
    await publishAccessState(store, {
      deletedIds: [], revokedIds: [], proofs: { lilac: "verified" },
    });
    const current = entry("lilac", { baseRevision: 1, proof: "unknown" });
    const changed = await publishRelease(store, [current]);
    const repeated = await publishRelease(store, [current]);
    expect(repeated.idempotent).toBe(true);
    const latest = await loadLatestRelease(store);
    for (const release of [changed.release, repeated.release, latest]) {
      expect(release?.entries[0]?.proof).toBe("unknown");
      for (const caller of ["team", "owner"] as const) {
        const result = retrieve(
          { entries: release!.entries },
          { caller, query: "lilac", now: "2026-12-18T13:00:00Z" },
        );
        expect(result.hits).toHaveLength(0);
      }
    }
  });

  it("requires both proofs and respects deletion, revocation and audience", () => {
    const cases = ["verified", "unknown", undefined] as const;
    let checked = 0;
    for (const audience of ["team", "owner", "unknown"] as const) {
      for (const proof of cases) {
        for (const recorded of cases) {
          for (const restriction of ["none", "deleted", "revoked"]) {
            const entries = currentEntries(applyAccessOverlay([entry("lilac", { audience, proof })], {
              schema: "tdl-brain-access/v1",
              version: 1,
              proofs: recorded ? { lilac: recorded } : {},
              deletedIds: restriction === "deleted" ? ["lilac"] : [],
              revokedIds: restriction === "revoked" ? ["lilac"] : [],
            }));
            for (const caller of ["team", "owner"] as const) {
              const allowed = restriction === "none" && proof === "verified" &&
                recorded === "verified" && (audience === "team" || audience === caller);
              const result = retrieve(
                { entries }, { caller, query: "lilac", now: "2026-12-18T13:00:00Z" },
              );
              expect(result.hits).toHaveLength(allowed ? 1 : 0);
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBe(162);
  });
});
