import { sha256Hex } from "./hash.js";
import {
  AlreadyExistsError,
  InjectedFailureError,
  NotFoundError,
  matchesName,
  type BrainStorage,
  type FailureHook,
  type StoredObject,
} from "./types.js";

interface MemoryRecord {
  bytes: Uint8Array;
  meta: StoredObject;
}

/**
 * In-memory create-only store with optional failure injection.
 * Concurrent create() of the same name is serialized so only one wins.
 */
export class MemoryStorage implements BrainStorage {
  private readonly objects = new Map<string, MemoryRecord>();
  private hooks: FailureHook[] = [];
  private chain: Promise<void> = Promise.resolve();
  private seq = 0;

  inject(hooks: FailureHook[]): void {
    this.hooks = [...hooks];
  }

  clearInjection(): void {
    this.hooks = [];
  }

  /** Test helper: mutate stored bytes without going through create(). */
  corruptForTest(name: string, bytes: Uint8Array): void {
    const rec = this.objects.get(name);
    if (!rec) throw new NotFoundError(name);
    rec.bytes = bytes;
    rec.meta = { ...rec.meta, size: bytes.byteLength, etag: sha256Hex(bytes) };
  }

  async create(name: string, bytes: Uint8Array): Promise<StoredObject> {
    return this.enqueue(async () => {
      this.consumeHook("before-create", name, "crash");
      if (this.objects.has(name)) throw new AlreadyExistsError(name);

      let stored = bytes;
      const after = this.peekHook("after-create", name);
      if (after?.mode === "corrupt") {
        stored = new TextEncoder().encode(`CORRUPT:${name}`);
        this.takeHook(after);
      } else if (after?.mode === "partial") {
        stored = bytes.slice(0, Math.max(0, Math.floor(bytes.byteLength / 2)));
        this.takeHook(after);
      }

      const now = new Date().toISOString();
      const meta: StoredObject = {
        name,
        id: `mem-${++this.seq}`,
        size: stored.byteLength,
        modifiedAt: now,
        etag: sha256Hex(stored),
      };
      this.objects.set(name, { bytes: stored, meta });

      if (after?.mode === "crash") {
        this.takeHook(after);
        throw new InjectedFailureError("after-create", `crash after creating ${name}`);
      }
      return { ...meta };
    });
  }

  async read(name: string): Promise<Uint8Array> {
    this.consumeHook("before-read", name, "crash");
    const rec = this.objects.get(name);
    if (!rec) throw new NotFoundError(name);
    return rec.bytes.slice();
  }

  async list(prefix = ""): Promise<StoredObject[]> {
    let files = [...this.objects.values()]
      .map((r) => ({ ...r.meta }))
      .filter((f) => f.name.startsWith(prefix))
      .sort((a, b) => a.name.localeCompare(b.name));

    const stale = this.hooks.find((h) => h.at === "list" && h.mode === "stale");
    if (stale && stale.at === "list") {
      this.takeHook(stale);
      if (stale.hideNames?.length) {
        const hide = new Set(stale.hideNames);
        files = files.filter((f) => !hide.has(f.name));
      }
      if (stale.hideNewest && stale.hideNewest > 0) {
        const newest = [...files]
          .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || b.name.localeCompare(a.name))
          .slice(0, stale.hideNewest)
          .map((f) => f.name);
        const hide = new Set(newest);
        files = files.filter((f) => !hide.has(f.name));
      }
    }
    return files;
  }

  private consumeHook(
    at: "before-create" | "before-read",
    name: string,
    mode: "crash",
  ): void {
    const hook = this.hooks.find(
      (h) => h.at === at && h.mode === mode && matchesName("name" in h ? h.name : undefined, name),
    );
    if (!hook) return;
    this.takeHook(hook);
    throw new InjectedFailureError(at, `crash at ${at} for ${name}`);
  }

  private peekHook(
    at: "after-create",
    name: string,
  ): Extract<FailureHook, { at: "after-create" }> | undefined {
    return this.hooks.find(
      (h): h is Extract<FailureHook, { at: "after-create" }> =>
        h.at === at && matchesName(h.name, name),
    );
  }

  private takeHook(hook: FailureHook): void {
    this.hooks = this.hooks.filter((h) => h !== hook);
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
