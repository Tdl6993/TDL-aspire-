import { mkdir, open, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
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

/**
 * Local-folder create-only store. Uses exclusive create (`wx`) so an existing
 * name is refused. Failure injection matches MemoryStorage for tests.
 */
export class FolderStorage implements BrainStorage {
  private hooks: FailureHook[] = [];

  constructor(private readonly rootDir: string) {}

  inject(hooks: FailureHook[]): void {
    this.hooks = [...hooks];
  }

  clearInjection(): void {
    this.hooks = [];
  }

  async create(name: string, bytes: Uint8Array): Promise<StoredObject> {
    this.consumeHook("before-create", name, "crash");
    const full = this.resolve(name);
    await mkdir(path.dirname(full), { recursive: true });

    let stored = bytes;
    const after = this.peekHook("after-create", name);
    if (after?.mode === "corrupt") {
      stored = new TextEncoder().encode(`CORRUPT:${name}`);
      this.takeHook(after);
    } else if (after?.mode === "partial") {
      stored = bytes.slice(0, Math.max(0, Math.floor(bytes.byteLength / 2)));
      this.takeHook(after);
    }

    let handle;
    try {
      handle = await open(full, "wx");
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === "EEXIST") throw new AlreadyExistsError(name);
      throw err;
    }
    try {
      await handle.writeFile(stored);
    } finally {
      await handle.close();
    }

    const meta = await this.statObject(name);
    if (after?.mode === "crash") {
      this.takeHook(after);
      throw new InjectedFailureError("after-create", `crash after creating ${name}`);
    }
    return meta;
  }

  async read(name: string): Promise<Uint8Array> {
    this.consumeHook("before-read", name, "crash");
    try {
      const buf = await readFile(this.resolve(name));
      return new Uint8Array(buf);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") throw new NotFoundError(name);
      throw err;
    }
  }

  async list(prefix = ""): Promise<StoredObject[]> {
    const names = await this.walk(this.rootDir, "");
    let files: StoredObject[] = [];
    for (const name of names) {
      if (!name.startsWith(prefix)) continue;
      files.push(await this.statObject(name));
    }
    files.sort((a, b) => a.name.localeCompare(b.name));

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

  private resolve(name: string): string {
    const normalized = name.replace(/\\/g, "/");
    if (normalized.includes("..") || path.isAbsolute(normalized)) {
      throw new Error(`refusing unsafe object name: ${name}`);
    }
    return path.join(this.rootDir, normalized);
  }

  private async statObject(name: string): Promise<StoredObject> {
    const full = this.resolve(name);
    const s = await stat(full);
    const bytes = await readFile(full);
    return {
      name,
      id: sha256Hex(name).slice(0, 16),
      size: s.size,
      modifiedAt: s.mtime.toISOString(),
      etag: sha256Hex(bytes),
    };
  }

  private async walk(dir: string, rel: string): Promise<string[]> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") return [];
      throw err;
    }
    const out: string[] = [];
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...(await this.walk(full, childRel)));
      else if (entry.isFile()) out.push(childRel.replace(/\\/g, "/"));
    }
    return out;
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
}
