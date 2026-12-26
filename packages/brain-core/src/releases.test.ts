import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FolderStorage } from "./storage/folder.js";
import { MemoryStorage } from "./storage/memory.js";
import { AlreadyExistsError } from "./storage/types.js";
import {
  commitRelease,
  loadLatestRelease,
  publishRelease,
  rollbackRelease,
} from "./releases/protocol.js";
import { ReleaseError, type IndexEntry } from "./releases/types.js";
import { manifestName } from "./storage/hash.js";

function entry(id: string, body: string): IndexEntry {
  return {
    id,
    title: id,
    body,
    source: `index:${id}`,
    checkedAt: "2026-12-18T12:00:00.000Z",
    authority: "approved",
    audience: "team",
    kind: "document",
    revision: 1,
    proof: "verified",
  };
}

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("create-only storage", () => {
  it("refuses a second create of the same name", async () => {
    const store = new MemoryStorage();
    await store.create("a.txt", new TextEncoder().encode("one"));
    await expect(store.create("a.txt", new TextEncoder().encode("two"))).rejects.toBeInstanceOf(
      AlreadyExistsError,
    );
    expect(new TextDecoder().decode(await store.read("a.txt"))).toBe("one");
  });

  it("lists id, size, modified time, and entity tag", async () => {
    const store = new MemoryStorage();
    await store.create("manifests/00000001.json", new TextEncoder().encode("{}"));
    const listed = await store.list("manifests/");
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBeTruthy();
    expect(listed[0]?.size).toBe(2);
    expect(listed[0]?.modifiedAt).toBeTruthy();
    expect(listed[0]?.etag).toBeTruthy();
  });
});

describe("safe index releases", () => {
  it("commits a verified release and reads it back", async () => {
    const store = new MemoryStorage();
    const result = await publishRelease(store, [entry("a", "alpha fact")]);
    expect(result.release.manifest.version).toBe(1);
    expect(result.release.entries.map((e) => e.id)).toEqual(["a"]);
    const latest = await loadLatestRelease(store);
    expect(latest?.indexSha256).toBe(result.release.indexSha256);
  });

  it("lets only one concurrent writer commit a given number and rebuilds the loser", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("base", "base fact")]);

    const [left, right] = await Promise.all([
      publishRelease(store, [entry("left", "left fact")]),
      publishRelease(store, [entry("right", "right fact")]),
    ]);

    const latest = await loadLatestRelease(store);
    expect(latest).toBeTruthy();
    const ids = latest!.entries.map((e) => e.id).sort();
    expect(ids).toEqual(["base", "left", "right"]);
    expect(new Set([left.release.manifest.version, right.release.manifest.version]).size).toBe(2);
    expect(latest!.manifest.version).toBe(3);
  });

  it("rejects a stale base version instead of committing on old state", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("a", "one")]);
    await expect(
      commitRelease(store, [entry("b", "two")], { expectedBaseVersion: null }),
    ).rejects.toMatchObject({ code: "STALE_BASE" });
    await expect(
      publishRelease(store, [entry("b", "two")], { expectedBaseVersion: null }),
    ).rejects.toMatchObject({ code: "STALE_BASE" });
    const rebuilt = await publishRelease(store, [entry("b", "two")]);
    expect(rebuilt.rebuilt).toBe(false);
    expect(rebuilt.release.entries.map((e) => e.id).sort()).toEqual(["a", "b"]);
  });

  it("survives a crash at every write and verify step", async () => {
    const steps: Array<{ name: string; hooks: Parameters<MemoryStorage["inject"]>[0] }> = [
      { name: "before index create", hooks: [{ at: "before-create", name: "objects/index/*", mode: "crash" }] },
      { name: "after index create", hooks: [{ at: "after-create", name: "objects/index/*", mode: "crash" }] },
      { name: "before index read", hooks: [{ at: "before-read", name: "objects/index/*", mode: "crash" }] },
      { name: "before manifest create", hooks: [{ at: "before-create", name: "manifests/*", mode: "crash" }] },
      { name: "after manifest create", hooks: [{ at: "after-create", name: "manifests/*", mode: "crash" }] },
      { name: "before manifest read", hooks: [{ at: "before-read", name: "manifests/*", mode: "crash" }] },
    ];

    for (const step of steps) {
      const store = new MemoryStorage();
      await publishRelease(store, [entry("keep", "validated")] );
      store.inject(step.hooks);
      await expect(commitRelease(store, [entry("next", step.name)])).rejects.toBeTruthy();
      store.clearInjection();

      const recovered = await publishRelease(store, [entry("next", step.name)]);
      const latest = await loadLatestRelease(store);
      expect(latest?.entries.some((e) => e.id === "keep"), step.name).toBe(true);
      expect(recovered.release.entries.some((e) => e.id === "next"), step.name).toBe(true);
    }
  });

  it("does not commit a partial or corrupt upload", async () => {
    for (const mode of ["partial", "corrupt"] as const) {
      const store = new MemoryStorage();
      await publishRelease(store, [entry("keep", "validated")]);
      store.inject([{ at: "after-create", name: "objects/index/*", mode }]);
      const result = await publishRelease(store, [entry("new", mode)]);
      store.clearInjection();
      expect(result.release.entries.map((e) => e.id).sort()).toEqual(["keep", "new"]);
      const latest = await loadLatestRelease(store);
      expect(latest?.manifest.version).toBe(2);
      const listed = await store.list("objects/index/");
      expect(listed.length).toBeGreaterThan(1);
    }
  });

  it("skips a corrupt manifest and keeps the previous validated release", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("a", "one")]);
    await publishRelease(store, [entry("b", "two")]);
    store.corruptForTest(manifestName(2), new TextEncoder().encode("{not-json"));
    const latest = await loadLatestRelease(store);
    expect(latest?.manifest.version).toBe(1);
    expect(latest?.entries.map((e) => e.id)).toEqual(["a"]);
  });

  it("recovers a committed release when folder listing is eventually consistent", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("a", "one")]);
    await publishRelease(store, [entry("b", "two")]);
    store.inject([{ at: "list", mode: "stale", hideNames: [manifestName(2)] }]);
    const probed = await loadLatestRelease(store);
    expect(probed?.manifest.version).toBe(2);
    expect(probed?.entries.map((e) => e.id).sort()).toEqual(["a", "b"]);
  });

  it("falls back to the previous validated release when the newest manifest is unreadable", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("a", "one")]);
    await publishRelease(store, [entry("b", "two")]);
    store.inject([{ at: "before-read", name: manifestName(2), mode: "crash" }]);
    await expect(loadLatestRelease(store)).rejects.toBeTruthy();
    store.clearInjection();
    store.corruptForTest(manifestName(2), new TextEncoder().encode("{bad"));
    const fallback = await loadLatestRelease(store);
    expect(fallback?.manifest.version).toBe(1);
  });

  it("is idempotent when the same entries are published again", async () => {
    const store = new MemoryStorage();
    const first = await publishRelease(store, [entry("a", "one")]);
    const second = await publishRelease(store, [entry("a", "one")]);
    expect(second.idempotent).toBe(true);
    expect(second.release.manifest.version).toBe(first.release.manifest.version);
    const listed = await store.list("manifests/");
    expect(listed).toHaveLength(1);
  });

  it("rolls back by writing a new manifest that points at earlier files", async () => {
    const store = new MemoryStorage();
    const first = await publishRelease(store, [entry("a", "one")]);
    await publishRelease(store, [entry("b", "two")]);
    const rolled = await rollbackRelease(store, 1);
    expect(rolled.manifest.kind).toBe("rollback");
    expect(rolled.manifest.rollbackOf).toBe(1);
    expect(rolled.manifest.version).toBe(3);
    expect(rolled.indexSha256).toBe(first.release.indexSha256);
    expect(rolled.entries.map((e) => e.id)).toEqual(["a"]);
    const stillThere = await store.read(first.release.manifest.index.name);
    expect(stillThere.byteLength).toBeGreaterThan(0);
  });

  it("keeps previously validated entries when publishing a later batch", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("old", "keep me")]);
    const next = await publishRelease(store, [entry("new", "add me")]);
    expect(next.release.entries.map((e) => e.id).sort()).toEqual(["new", "old"]);
    expect(next.release.manifest.carriedForwardCount).toBe(1);
  });

  it("works against a local folder store with exclusive create", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "brain-release-"));
    dirs.push(dir);
    const store = new FolderStorage(dir);
    await publishRelease(store, [entry("folder", "local")]);
    await expect(
      store.create("manifests/00000001.json", new TextEncoder().encode("nope")),
    ).rejects.toBeInstanceOf(AlreadyExistsError);
    const latest = await loadLatestRelease(store);
    expect(latest?.entries[0]?.id).toBe("folder");
  });
});

describe("ReleaseError", () => {
  it("is identifiable", () => {
    expect(new ReleaseError("CONFLICT", "x").code).toBe("CONFLICT");
  });
});
