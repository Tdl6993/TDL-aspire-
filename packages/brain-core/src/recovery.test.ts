import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  acceptBatch, assertReplayAllowed, checkUncertain, emptyLedger,
  ledgerCounts, markInFlight, markUnresolved,
} from "./ledger.js";
import { MemoryStorage } from "./storage/memory.js";
import { utf8Bytes } from "./storage/hash.js";
import {
  loadLatestAccessState, loadLatestRelease, publishAccessState,
  publishRelease, rollbackRelease,
} from "./releases/protocol.js";
import type { IndexEntry } from "./releases/types.js";

const now = "2026-12-26T15:00:00Z";
const id = "fixture";
function pending() {
  const s = emptyLedger();
  acceptBatch(s, [id], now);
  markInFlight(s, id, now);
  checkUncertain(s, id, {}, now);
  return s;
}

describe("reconcile a missing result", () => {
  it("resolves a recorded unresolved outcome only on verified readback", () => {
    const s = emptyLedger();
    acceptBatch(s, [id], now);
    markUnresolved(s, id, now);
    const before = structuredClone(s);
    assert.throws(() => markInFlight(s, id, now), { code: "CHECK_REQUIRED" });
    assert.deepEqual(s, before);
    checkUncertain(s, id, { verifiedReadback: true, disposition: "excluded" }, now);
    assert.equal(ledgerCounts(s).unresolved, 0);
    assert.equal(ledgerCounts(s).excluded, 1);
  });
  it("rejects conflicting search evidence before mutation", () => {
    const s = pending();
    const before = structuredClone(s);
    assert.throws(() => checkUncertain(s, id, {
      verifiedReadback: true, disposition: "absent", searchable: true,
    }, now), { code: "CONTRADICTORY_OBSERVATION" });
    assert.deepEqual(s, before);
  });
  it("rejects a late result from the first attempt after a retry claim", async () => {
    const s = pending();
    const absence = { verifiedReadback: true, disposition: "absent" as const, attempt: 1 };
    checkUncertain(s, id, absence, now);
    const claims = await Promise.allSettled([0, 1].map(async () => markInFlight(s, id, now)));
    assert.equal(claims.filter(x => x.status === "fulfilled").length, 1);
    assert.equal(s.dailyAccepted["2026-12-26"].length, 1);
    const claimed = structuredClone(s);
    assert.throws(() => checkUncertain(s, id, absence, now));
    assert.throws(() => checkUncertain(s, id, { verifiedReadback: true, persisted: true }, now));
    assert.deepEqual(s, claimed);
    checkUncertain(s, id, { verifiedReadback: true, disposition: "persisted", attempt: 2 }, now);
    assert.equal(ledgerCounts(s).persisted, 1);
  });
  it("does not infer absence from a negative flag alone", () => {
    const s = pending();
    checkUncertain(s, id, { verifiedReadback: true, persisted: false }, now);
    assert.throws(() => assertReplayAllowed(s, id), { code: "CHECK_REQUIRED" });
    assert.deepEqual(acceptBatch(s, [id], now).accepted, []);
  });
  it("retains the daily limit across midnight on retry", () => {
    const s = pending();
    checkUncertain(s, id, { verifiedReadback: true, disposition: "absent" }, now);
    s.dailyAccepted["2026-12-27"] = Array.from({ length: 1000 }, (_, i) => "other" + i);
    const before = structuredClone(s);
    assert.throws(() => markInFlight(s, id, "2026-12-27T05:01:00Z"), { code: "DAILY_LIMIT" });
    assert.deepEqual(s, before);
  });
});

const row: IndexEntry = {
  id, title: "Example", source: "fixture", authority: "approved", checkedAt: now,
  kind: "document", body: "Fictional only", audience: "team", proof: "verified",
};
const allowed = { deletedIds: [], revokedIds: [], proofs: { fixture: "verified" as const } };
const revoked = { ...allowed, revokedIds: [id] };
const second = "access/00000002.json";
async function seeded() {
  const s = new MemoryStorage();
  await publishRelease(s, [row]);
  await publishAccessState(s, allowed);
  return s;
}

describe("access evidence on recovery", () => {
  it("rejects an invalid proof map before rollback", async () => {
    const s = await seeded();
    await publishAccessState(s, revoked);
    s.corruptForTest(second, utf8Bytes(JSON.stringify({
      schema: "tdl-brain-access/v1", version: 2, ...allowed, proofs: [],
    })));
    await assert.rejects(rollbackRelease(s, 1));
    assert.equal((await s.list("manifests/")).length, 1);
  });
  it("rejects a stale snapshot even when the listing omits a revocation", async () => {
    const s = await seeded();
    const older = await loadLatestAccessState(s);
    await publishAccessState(s, revoked);
    s.inject([{ at: "list", mode: "stale", hideNames: [second] }]);
    assert.equal((await loadLatestAccessState(s)).version, 2);
    await assert.rejects(loadLatestRelease(s, { accessState: older }));
  });
  it("rechecks access even on idempotent publication", async () => {
    const s = await seeded();
    await publishAccessState(s, revoked);
    const repeated = await publishRelease(s, [row]);
    assert.equal(repeated.idempotent, true);
    assert.equal(repeated.release.entries[0].audience, "unknown");
  });
  it("refuses an overlong gap in the access listing", async () => {
    const s = await seeded();
    for (let i = 0; i < 32; i++) await publishAccessState(s, allowed);
    await publishAccessState(s, revoked);
    s.inject([{ at: "list", mode: "stale", hideNewest: 33 }]);
    await assert.rejects(loadLatestAccessState(s));
  });
  it("blocks a new release while permissions are unreadable", async () => {
    const s = await seeded();
    s.corruptForTest("access/00000001.json", utf8Bytes("invalid"));
    await assert.rejects(publishRelease(s, [{ ...row, id: "next" }]));
    assert.equal((await s.list("manifests/")).length, 1);
  });
  it("treats missing current proof as unknown on rollback", async () => {
    const s = await seeded();
    await publishAccessState(s, { ...allowed, proofs: {} });
    const result = await rollbackRelease(s, 1);
    assert.equal(result.entries[0].proof, "unknown");
    assert.equal(result.entries[0].audience, "unknown");
  });
});
