import { describe, expect, it } from "vitest";
import {
  acceptBatch,
  assertReplayAllowed,
  checkUncertain,
  emptyLedger,
  ledgerCounts,
  markEligible,
  markExcluded,
  markInFlight,
  markOcrCompanionVerified,
  markPersisted,
  markReadable,
  markScreened,
  markSearchable,
  markUnresolved,
  MAX_BATCH_SIZE,
  newYorkDay,
} from "./ledger.js";

describe("ingestion ledger", () => {
  it("keeps counts unknown until they are actually measured", () => {
    const counts = ledgerCounts(emptyLedger());
    expect(counts.totalOriginals).toBeNull();
    expect(counts.readableOriginals).toBeNull();
    expect(counts.verifiedOcrCompanions).toBeNull();
    expect(counts.eligible).toBeNull();
    expect(counts.screened).toBeNull();
    expect(counts.searchable).toBeNull();
    expect(counts.persisted).toBeNull();
    expect(counts.excluded).toBeNull();
    expect(counts.unresolved).toBeNull();
  });

  it("does not treat OCR verification as ingestion", () => {
    const state = emptyLedger();
    const now = "2026-12-24T15:00:00.000Z";
    acceptBatch(state, ["orig-1"], now);
    markReadable(state, "orig-1", true, now);
    markOcrCompanionVerified(state, "orig-1", now);
    const counts = ledgerCounts(state);
    expect(counts.verifiedOcrCompanions).toBe(1);
    expect(counts.searchable).toBeNull();
    expect(counts.persisted).toBeNull();
    expect(state.originals["orig-1"]?.persisted).toBe(false);
    expect(state.originals["orig-1"]?.searchable).toBe(false);
  });

  it("rejects batches larger than 20 and tracks separate counts", () => {
    const state = emptyLedger();
    const now = "2026-12-24T15:00:00.000Z";
    const tooMany = Array.from({ length: MAX_BATCH_SIZE + 1 }, (_, i) => `id-${i}`);
    expect(() => acceptBatch(state, tooMany, now)).toThrow(/batch size/);

    acceptBatch(state, ["a", "b", "c"], now);
    markReadable(state, "a", true, now);
    markReadable(state, "b", false, now);
    markEligible(state, "a", true, now);
    markScreened(state, "a", now);
    markSearchable(state, "a", now);
    markPersisted(state, "a", now);
    markExcluded(state, "c", now);
    markUnresolved(state, "b", now);

    const counts = ledgerCounts(state);
    expect(counts.totalOriginals).toBe(3);
    expect(counts.readableOriginals).toBe(1);
    expect(counts.eligible).toBe(1);
    expect(counts.screened).toBe(1);
    expect(counts.searchable).toBe(1);
    expect(counts.persisted).toBe(1);
    expect(counts.excluded).toBe(1);
    expect(counts.unresolved).toBe(1);
  });

  it("never repeats finished work and requires a check before replaying uncertain items", () => {
    const state = emptyLedger();
    const now = "2026-12-24T15:00:00.000Z";
    acceptBatch(state, ["done", "maybe"], now);
    markPersisted(state, "done", now);
    markInFlight(state, "maybe", now);

    const again = acceptBatch(state, ["done", "maybe"], now);
    expect(again.skippedFinished).toEqual(["done"]);
    expect(again.needsCheck).toEqual(["maybe"]);
    expect(() => assertReplayAllowed(state, "done")).toThrow(/already finished/);
    expect(() => assertReplayAllowed(state, "maybe")).toThrow(/must be checked/);

    checkUncertain(
      state,
      "maybe",
      { verifiedReadback: true, disposition: "absent", persisted: false, note: "not in store" },
      now,
    );
    expect(() => assertReplayAllowed(state, "maybe")).not.toThrow();
  });

  it("counts unique originals on the America/New_York calendar day", () => {
    expect(newYorkDay("2026-12-25T04:30:00.000Z")).toBe("2026-12-24");
    expect(newYorkDay("2026-12-25T05:30:00.000Z")).toBe("2026-12-25");

    const state = emptyLedger();
    const day = "2026-12-24T16:00:00.000Z";
    state.dailyAccepted[newYorkDay(day)] = Array.from({ length: 1000 }, (_, i) => `old-${i}`);
    expect(() => acceptBatch(state, ["fresh"], day)).toThrow(/daily unique original limit/);
    const nextDay = acceptBatch(state, ["fresh"], "2026-12-25T16:00:00.000Z");
    expect(nextDay.accepted).toEqual(["fresh"]);
  });
});
