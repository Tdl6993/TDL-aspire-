import { describe, expect, it } from "vitest";
import { MemoryStorage } from "./storage/memory.js";
import {
  loadLatestAccessState,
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
  markEligible,
  markExcluded,
  markInFlight,
  markPersisted,
  markReadable,
  markUnresolved,
} from "./ledger.js";
import type { LedgerState } from "./ledger.js";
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

function ledgerSnapshot(state: LedgerState, id: string): string {
  return JSON.stringify({ rec: state.originals[id], counts: ledgerCounts(state) });
}

describe("READBACK26: ledger state machine", () => {
  it("holds on empty observation then accepts verified persisted or excluded", () => {
    const now = "2026-12-24T15:00:00.000Z";
    for (const disposition of ["persisted", "excluded"] as const) {
      const state = emptyLedger();
      acceptBatch(state, ["held"], now);
      markInFlight(state, "held", now);
      checkUncertain(state, "held", {}, now);
      expect(state.originals.held?.terminal).toBeNull();
      expect(() => assertReplayAllowed(state, "held")).toThrow(/must be checked/);

      checkUncertain(state, "held", { verifiedReadback: true, disposition }, now);
      expect(state.originals.held?.terminal).toBe(disposition);
      const counts = ledgerCounts(state);
      expect(counts.persisted).toBe(disposition === "persisted" ? 1 : null);
      expect(counts.excluded).toBe(disposition === "excluded" ? 1 : null);
    }
  });

  it("rejects checkUncertain and markInFlight on finished records with zero mutation", () => {
    const now = "2026-12-24T15:00:00.000Z";
    const finishers: Array<(state: LedgerState, id: string) => void> = [
      (state, id) => markPersisted(state, id, now),
      (state, id) => markExcluded(state, id, now),
      (state, id) => markEligible(state, id, false, now),
      (state, id) => markReadable(state, id, false, now),
    ];

    for (const finish of finishers) {
      const state = emptyLedger();
      acceptBatch(state, ["done"], now);
      finish(state, "done");
      const before = ledgerSnapshot(state, "done");
      expect(() => checkUncertain(state, "done", {}, now)).toThrow(/already finished/);
      expect(ledgerSnapshot(state, "done")).toBe(before);
      expect(() =>
        checkUncertain(state, "done", { verifiedReadback: true, disposition: "absent" }, now),
      ).toThrow(/already finished/);
      expect(ledgerSnapshot(state, "done")).toBe(before);
      expect(() =>
        checkUncertain(state, "done", { verifiedReadback: true, disposition: "excluded" }, now),
      ).toThrow(/already finished/);
      expect(ledgerSnapshot(state, "done")).toBe(before);
      expect(() => markInFlight(state, "done", now)).toThrow(/already finished/);
      expect(ledgerSnapshot(state, "done")).toBe(before);
    }
  });

  it("rejects contradictory observations before any mutation", () => {
    const now = "2026-12-24T15:00:00.000Z";
    const cases = [
      { verifiedReadback: true, disposition: "absent" as const, persisted: true },
      { verifiedReadback: true, disposition: "excluded" as const, persisted: true },
      { verifiedReadback: true, disposition: "persisted" as const, persisted: false },
    ];
    for (const observation of cases) {
      const state = emptyLedger();
      acceptBatch(state, ["maybe"], now);
      markInFlight(state, "maybe", now);
      const before = ledgerSnapshot(state, "maybe");
      expect(() => checkUncertain(state, "maybe", observation, now)).toThrow(/contradicts/);
      expect(ledgerSnapshot(state, "maybe")).toBe(before);
    }
  });

  it("allows exactly one resume after an absent readback", () => {
    const state = emptyLedger();
    const now = "2026-12-24T15:00:00.000Z";
    acceptBatch(state, ["retry-me"], now);
    markInFlight(state, "retry-me", now);
    checkUncertain(
      state,
      "retry-me",
      { verifiedReadback: true, disposition: "absent" },
      now,
    );
    expect(state.originals["retry-me"]?.status).toBe("retryable");
    markInFlight(state, "retry-me", now);
    expect(state.originals["retry-me"]?.status).toBe("in_flight");
    expect(() => markInFlight(state, "retry-me", now)).toThrow(/already in flight/);
    const again = acceptBatch(state, ["retry-me"], now);
    expect(again.accepted).toEqual([]);
    expect(state.dailyAccepted["2026-12-24"]).toEqual(["retry-me"]);
  });
});

describe("READBACK26: fail-closed access state", () => {
  it("fails closed when the newest access state is corrupt and writes no rollback manifest", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("X", "visible fact")]);
    await publishAccessState(store, {
      deletedIds: [],
      revokedIds: [],
      proofs: { X: "verified" },
    });
    await publishAccessState(store, {
      deletedIds: ["X"],
      revokedIds: [],
      proofs: { X: "verified" },
    });
    store.corruptForTest("access/00000002.json", new TextEncoder().encode("{bad"));

    await expect(loadLatestAccessState(store)).rejects.toMatchObject({
      code: "ACCESS_STATE_INVALID",
    });
    await expect(loadLatestRelease(store)).rejects.toMatchObject({
      code: "ACCESS_STATE_INVALID",
    });
    const before = await store.list("manifests/");
    await expect(rollbackRelease(store, 1)).rejects.toMatchObject({
      code: "ACCESS_STATE_INVALID",
    });
    const after = await store.list("manifests/");
    expect(after.map((f) => f.name)).toEqual(before.map((f) => f.name));
  });

  it("fails closed when the sole access v1 file is corrupt", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("X", "visible fact")]);
    await publishAccessState(store, {
      deletedIds: [],
      revokedIds: [],
      proofs: { X: "verified" },
    });
    store.corruptForTest("access/00000001.json", new TextEncoder().encode("not-json"));
    await expect(loadLatestAccessState(store)).rejects.toMatchObject({
      code: "ACCESS_STATE_INVALID",
    });
  });
});
