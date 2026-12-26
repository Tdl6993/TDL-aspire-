import { describe, expect, it } from "vitest";
import { MemoryStorage } from "./storage/memory.js";
import type { BrainStorage, StoredObject } from "./storage/types.js";
import {
  loadLatestRelease,
  publishRelease,
  rollbackRelease,
} from "./releases/protocol.js";
import type { IndexEntry } from "./releases/types.js";
import { retrieve } from "./retrieve.js";

type Restriction = "owner" | "deleted" | "revoked" | "proof";

function entry(id: string, extra: Partial<IndexEntry> = {}): IndexEntry {
  return {
    id,
    title: id,
    body: extra.body ?? `${id} fictional team copy`,
    source: `index:${id}`,
    checkedAt: "2026-12-18T12:00:00.000Z",
    authority: "approved",
    audience: "team",
    kind: "document",
    revision: 1,
    proof: "verified",
    ...extra,
  };
}

function restricted(kind: Restriction): IndexEntry {
  if (kind === "owner") return entry("note", { audience: "owner", baseRevision: 1, body: "owner copy" });
  if (kind === "deleted") return entry("note", { deleted: true, baseRevision: 1 });
  if (kind === "revoked") return entry("note", { accessRevoked: true, baseRevision: 1 });
  return entry("note", { proof: "unknown", baseRevision: 1 });
}

function teamVisible(entries: IndexEntry[] | undefined): boolean {
  const result = retrieve(
    { entries: entries ?? [] },
    { query: "fictional team copy", caller: "team", now: "2026-12-18T18:00:00.000Z" },
  );
  return result.hits.some((hit) => hit.id === "note");
}

class HookStorage implements BrainStorage {
  manifestsLists = 0;
  onManifestList?: (count: number) => Promise<void>;
  onManifestCreate?: (name: string) => Promise<void>;

  constructor(readonly inner: MemoryStorage) {}

  create(name: string, bytes: Uint8Array): Promise<StoredObject> {
    return this.inner.create(name, bytes).then(async (created) => {
      if (this.onManifestCreate && name.startsWith("manifests/")) {
        await this.onManifestCreate(name);
      }
      return created;
    });
  }

  read(name: string): Promise<Uint8Array> {
    return this.inner.read(name);
  }

  async list(prefix?: string): Promise<StoredObject[]> {
    if (!prefix || prefix.startsWith("manifests")) {
      this.manifestsLists += 1;
      if (this.onManifestList) await this.onManifestList(this.manifestsLists);
    }
    return this.inner.list(prefix);
  }
}

describe("rollback restriction race", () => {
  for (const kind of ["owner", "deleted", "revoked", "proof"] as const) {
    it(`does not restore a team copy after an intervening ${kind} restriction`, async () => {
      const inner = new MemoryStorage();
      const store = new HookStorage(inner);
      await publishRelease(store, [entry("note")]);
      await publishRelease(store, [entry("other", { body: "second version" })]);

      store.manifestsLists = 0;
      store.onManifestList = async (count) => {
        // The restriction check lists manifests first. Land version 3 on the
        // later listing that currently chooses the rollback version number.
        if (count !== 2) return;
        store.onManifestList = undefined;
        await publishRelease(store, [restricted(kind)]);
      };

      await expect(rollbackRelease(store, 1)).rejects.toBeTruthy();
      const latest = await loadLatestRelease(store);
      expect(teamVisible(latest?.entries)).toBe(false);
    });
  }

  it("still rolls back when no restriction intervenes", async () => {
    const store = new MemoryStorage();
    await publishRelease(store, [entry("note")]);
    await publishRelease(store, [entry("other", { body: "second version" })]);
    const rolled = await rollbackRelease(store, 1);
    expect(rolled.manifest.kind).toBe("rollback");
    expect(rolled.entries.map((e) => e.id)).toEqual(["note"]);
    expect(teamVisible(rolled.entries)).toBe(true);
  });
});

describe("delayed publish restriction race", () => {
  for (const kind of ["owner", "deleted", "revoked", "proof"] as const) {
    it(`does not return a superseded team copy after a later ${kind} restriction`, async () => {
      const inner = new MemoryStorage();
      const store = new HookStorage(inner);
      await publishRelease(store, [entry("seed", { body: "seed fact" })]);

      let delayed: Promise<unknown> | undefined;
      store.onManifestCreate = async (name) => {
        if (name !== "manifests/00000002.json") return;
        store.onManifestCreate = undefined;
        delayed = publishRelease(store, [restricted(kind)]);
        await delayed;
      };

      const published = await publishRelease(store, [entry("note")]);
      const fresh = await loadLatestRelease(store);
      expect(teamVisible(fresh?.entries)).toBe(false);
      expect(teamVisible(published.release.entries)).toBe(false);
    });
  }

  it("returns the published team copy when no restriction intervenes", async () => {
    const store = new MemoryStorage();
    const published = await publishRelease(store, [entry("note")]);
    expect(published.release.manifest.version).toBe(1);
    expect(teamVisible(published.release.entries)).toBe(true);
    const fresh = await loadLatestRelease(store);
    expect(teamVisible(fresh?.entries)).toBe(true);
  });
});
