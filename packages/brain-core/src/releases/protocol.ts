import { randomUUID } from "node:crypto";
import { normalizeAudience } from "../audience.js";
import {
  bytesToUtf8,
  canonicalJson,
  manifestName,
  parseManifestVersion,
  sha256Hex,
  utf8Bytes,
} from "../storage/hash.js";
import {
  AlreadyExistsError,
  InjectedFailureError,
  NotFoundError,
  type BrainStorage,
} from "../storage/types.js";
import {
  ReleaseError,
  type IndexEntry,
  type ReleaseManifest,
  type ValidatedRelease,
} from "./types.js";

const INDEX_SCHEMA = "tdl-brain-index/v1" as const;
const MANIFEST_SCHEMA = "tdl-brain-manifest/v1" as const;

export interface PublishOptions {
  now?: string;
  /** If set, refuse to commit when latest validated version is not this value. */
  expectedBaseVersion?: number | null;
  /** When true, do not rebuild after a lost race; surface CONFLICT/STALE_BASE. */
  rebuildOnConflict?: boolean;
  maxRebuilds?: number;
}

export interface PublishResult {
  release: ValidatedRelease;
  rebuilt: boolean;
  idempotent: boolean;
}

function normalizeEntry(entry: IndexEntry): IndexEntry {
  return {
    id: String(entry.id),
    title: String(entry.title ?? ""),
    body: String(entry.body ?? ""),
    source: String(entry.source ?? "index"),
    checkedAt: entry.checkedAt ?? null,
    authority: entry.authority ?? "unknown",
    audience: normalizeAudience(entry.audience),
    kind: String(entry.kind ?? "document"),
    staleAfterDays: entry.staleAfterDays,
    operational: Boolean(entry.operational),
  };
}

export function mergeEntries(
  previous: IndexEntry[],
  incoming: IndexEntry[],
): { entries: IndexEntry[]; carriedForwardCount: number } {
  const byId = new Map<string, IndexEntry>();
  for (const entry of previous) byId.set(entry.id, normalizeEntry(entry));
  const previousIds = new Set(byId.keys());
  for (const entry of incoming) byId.set(entry.id, normalizeEntry(entry));
  const entries = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  const incomingIds = new Set(incoming.map((e) => e.id));
  const carriedForwardCount = [...previousIds].filter((id) => !incomingIds.has(id)).length;
  return { entries, carriedForwardCount };
}

function indexBytes(entries: IndexEntry[]): Uint8Array {
  return utf8Bytes(
    canonicalJson({
      schema: INDEX_SCHEMA,
      entries: entries.map(normalizeEntry).sort((a, b) => a.id.localeCompare(b.id)),
    }),
  );
}

function indexObjectName(sha256: string): string {
  return `objects/index/${sha256}.json`;
}

async function readJson(storage: BrainStorage, name: string): Promise<unknown> {
  const bytes = await storage.read(name);
  return JSON.parse(bytesToUtf8(bytes)) as unknown;
}

function isManifest(value: unknown): value is ReleaseManifest {
  if (!value || typeof value !== "object") return false;
  const m = value as ReleaseManifest;
  return (
    m.schema === MANIFEST_SCHEMA &&
    Number.isInteger(m.version) &&
    m.version >= 1 &&
    typeof m.createdAt === "string" &&
    (m.kind === "commit" || m.kind === "rollback") &&
    !!m.index &&
    typeof m.index.name === "string" &&
    typeof m.index.sha256 === "string" &&
    typeof m.index.size === "number" &&
    typeof m.index.entryCount === "number"
  );
}

async function verifyIndexBlob(
  storage: BrainStorage,
  ref: ReleaseManifest["index"],
): Promise<IndexEntry[]> {
  let bytes: Uint8Array;
  try {
    bytes = await storage.read(ref.name);
  } catch (err) {
    if (err instanceof NotFoundError) {
      throw new ReleaseError("VERIFY_FAILED", `index object missing: ${ref.name}`);
    }
    throw err;
  }
  if (bytes.byteLength !== ref.size) {
    throw new ReleaseError("VERIFY_FAILED", `index size mismatch for ${ref.name}`);
  }
  const digest = sha256Hex(bytes);
  if (digest !== ref.sha256) {
    throw new ReleaseError("VERIFY_FAILED", `index checksum mismatch for ${ref.name}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytesToUtf8(bytes));
  } catch {
    throw new ReleaseError("VERIFY_FAILED", `index JSON corrupt: ${ref.name}`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new ReleaseError("VERIFY_FAILED", `index schema invalid: ${ref.name}`);
  }
  const blob = parsed as { schema?: string; entries?: unknown };
  if (blob.schema !== INDEX_SCHEMA || !Array.isArray(blob.entries)) {
    throw new ReleaseError("VERIFY_FAILED", `index schema invalid: ${ref.name}`);
  }
  if (blob.entries.length !== ref.entryCount) {
    throw new ReleaseError("VERIFY_FAILED", `index entryCount mismatch for ${ref.name}`);
  }
  return blob.entries.map((e) => normalizeEntry(e as IndexEntry));
}

export async function validateManifest(
  storage: BrainStorage,
  manifest: ReleaseManifest,
): Promise<ValidatedRelease> {
  const entries = await verifyIndexBlob(storage, manifest.index);
  return { manifest, entries, indexSha256: manifest.index.sha256 };
}

async function manifestExists(storage: BrainStorage, version: number): Promise<boolean> {
  try {
    await storage.read(manifestName(version));
    return true;
  } catch (err) {
    if (err instanceof NotFoundError) return false;
    if (err instanceof InjectedFailureError) throw err;
    return true;
  }
}

/**
 * Discover candidate manifest versions from listing, then probe forward by
 * name. Listing can lag; a successful read of N+1 means that number is taken
 * even if the folder listing has not caught up.
 */
async function discoverManifestVersions(storage: BrainStorage): Promise<number[]> {
  const listed = await storage.list("manifests/");
  const found = new Set<number>();
  for (const file of listed) {
    const v = parseManifestVersion(file.name);
    if (v) found.add(v);
  }
  let probe = (found.size ? Math.max(...found) : 0) + 1;
  for (let i = 0; i < 32; i++, probe++) {
    if (await manifestExists(storage, probe)) found.add(probe);
    else break;
  }
  if (found.size === 0) {
    for (let v = 1; v <= 32; v++) {
      if (await manifestExists(storage, v)) found.add(v);
      else break;
    }
  }
  return [...found].sort((a, b) => b - a);
}

/**
 * Readers take the highest manifest that fully validates: schema, referenced
 * object readable by name, size, checksum, and entry count. Listing is only
 * a hint; names are probed forward so a lagging listing does not hide a
 * committed release that is already readable. If the newest candidate is
 * unreadable, the reader falls back to the previous fully validated release.
 */
export async function loadLatestRelease(
  storage: BrainStorage,
): Promise<ValidatedRelease | null> {
  const versions = await discoverManifestVersions(storage);

  for (const version of versions) {
    const name = manifestName(version);
    try {
      const parsed = await readJson(storage, name);
      if (!isManifest(parsed) || parsed.version !== version) continue;
      return await validateManifest(storage, parsed);
    } catch (err) {
      if (err instanceof InjectedFailureError) throw err;
      // Corrupt or incomplete manifests are skipped.
    }
  }
  return null;
}

async function listedMaxManifestVersion(storage: BrainStorage): Promise<number> {
  const versions = await discoverManifestVersions(storage);
  return versions[0] ?? 0;
}

async function readBackMatches(
  storage: BrainStorage,
  name: string,
  bytes: Uint8Array,
  sha256: string,
): Promise<boolean> {
  try {
    const readBack = await storage.read(name);
    return readBack.byteLength === bytes.byteLength && sha256Hex(readBack) === sha256;
  } catch (err) {
    if (err instanceof NotFoundError) return false;
    throw err;
  }
}

async function ensureIndexObject(
  storage: BrainStorage,
  entries: IndexEntry[],
): Promise<{ name: string; sha256: string; size: number; entryCount: number }> {
  const bytes = indexBytes(entries);
  const sha256 = sha256Hex(bytes);
  const preferred = indexObjectName(sha256);

  const tryCreate = async (name: string): Promise<boolean> => {
    try {
      await storage.create(name, bytes);
    } catch (err) {
      if (!(err instanceof AlreadyExistsError)) throw err;
    }
    // Always read back by name. Do not trust listing or the create response.
    return readBackMatches(storage, name, bytes, sha256);
  };

  if (await tryCreate(preferred)) {
    return { name: preferred, sha256, size: bytes.byteLength, entryCount: entries.length };
  }

  // A partial or corrupt object may already occupy the content-addressed name.
  // Create-only storage cannot replace it, so write a unique sibling and point
  // the manifest at the verified copy.
  const fallback = `objects/index/${sha256}.${randomUUID()}.json`;
  if (await tryCreate(fallback)) {
    return { name: fallback, sha256, size: bytes.byteLength, entryCount: entries.length };
  }

  throw new ReleaseError(
    "VERIFY_FAILED",
    `index read-back failed for ${preferred}; refusing to commit a manifest`,
  );
}

async function writeManifest(
  storage: BrainStorage,
  manifest: ReleaseManifest,
): Promise<void> {
  const name = manifestName(manifest.version);
  const bytes = utf8Bytes(canonicalJson(manifest));
  await storage.create(name, bytes);
  const readBack = await storage.read(name);
  if (sha256Hex(readBack) !== sha256Hex(bytes)) {
    throw new ReleaseError("VERIFY_FAILED", `manifest read-back failed for ${name}`);
  }
  const parsed = JSON.parse(bytesToUtf8(readBack)) as unknown;
  if (!isManifest(parsed) || parsed.version !== manifest.version) {
    throw new ReleaseError("VERIFY_FAILED", `manifest schema failed for ${name}`);
  }
  await validateManifest(storage, parsed);
}

/**
 * Commit one release from a known base. Does not rebuild. A lost create-only
 * race on the next manifest number surfaces as CONFLICT.
 */
export async function commitRelease(
  storage: BrainStorage,
  incoming: IndexEntry[],
  options: PublishOptions = {},
): Promise<PublishResult> {
  const latest = await loadLatestRelease(storage);
  const baseVersion = latest?.manifest.version ?? null;
  if (
    options.expectedBaseVersion !== undefined &&
    options.expectedBaseVersion !== baseVersion
  ) {
    throw new ReleaseError(
      "STALE_BASE",
      `expected base version ${String(options.expectedBaseVersion)} but latest is ${String(baseVersion)}`,
    );
  }

  const previous = latest?.entries ?? [];
  const { entries, carriedForwardCount } = mergeEntries(previous, incoming);
  const bytes = indexBytes(entries);
  const sha256 = sha256Hex(bytes);

  if (latest && latest.indexSha256 === sha256) {
    return { release: latest, rebuilt: false, idempotent: true };
  }

  const indexRef = await ensureIndexObject(storage, entries);

  // Re-check the base after writing the immutable blob. Another writer may
  // have committed while we were uploading.
  const afterWrite = await loadLatestRelease(storage);
  const afterVersion = afterWrite?.manifest.version ?? null;
  if (afterVersion !== baseVersion) {
    throw new ReleaseError(
      "STALE_BASE",
      `base moved from ${String(baseVersion)} to ${String(afterVersion)} during upload`,
    );
  }

  const listedMax = await listedMaxManifestVersion(storage);
  const nextVersion = Math.max(listedMax, baseVersion ?? 0) + 1;

  // Listing and validation can race. Recheck immediately before the
  // create-only manifest write so a stale snapshot cannot skip a winner.
  const beforeCommit = await loadLatestRelease(storage);
  const beforeVersion = beforeCommit?.manifest.version ?? null;
  if (beforeVersion !== baseVersion) {
    throw new ReleaseError(
      "STALE_BASE",
      `base moved from ${String(baseVersion)} to ${String(beforeVersion)} before commit`,
    );
  }
  const manifest: ReleaseManifest = {
    schema: MANIFEST_SCHEMA,
    version: nextVersion,
    previousVersion: baseVersion,
    createdAt: options.now ?? new Date().toISOString(),
    kind: "commit",
    rollbackOf: null,
    index: indexRef,
    carriedForwardCount,
  };

  try {
    await writeManifest(storage, manifest);
  } catch (err) {
    if (err instanceof AlreadyExistsError) {
      throw new ReleaseError(
        "CONFLICT",
        `manifest ${manifestName(nextVersion)} already exists; rebuild on the new latest release`,
      );
    }
    throw err;
  }

  const committed = await loadLatestRelease(storage);
  if (!committed || committed.manifest.version !== nextVersion) {
    // Listing may lag; read the manifest we just created by name.
    const parsed = (await readJson(storage, manifestName(nextVersion))) as ReleaseManifest;
    const validated = await validateManifest(storage, parsed);
    return { release: validated, rebuilt: false, idempotent: false };
  }
  return { release: committed, rebuilt: false, idempotent: false };
}

/**
 * Publish incoming entries. On a lost race or stale base, rebuild on the new
 * latest release so previously validated entries and the loser's work survive.
 */
export async function publishRelease(
  storage: BrainStorage,
  incoming: IndexEntry[],
  options: PublishOptions = {},
): Promise<PublishResult> {
  const rebuild = options.rebuildOnConflict !== false;
  const maxRebuilds = options.maxRebuilds ?? 8;
  let rebuilt = false;
  let expected = options.expectedBaseVersion;

  for (let attempt = 0; attempt <= maxRebuilds; attempt++) {
    try {
      const result = await commitRelease(storage, incoming, {
        ...options,
        expectedBaseVersion: expected,
      });
      return { ...result, rebuilt };
    } catch (err) {
      const retryable =
        err instanceof ReleaseError &&
        (err.code === "CONFLICT" || err.code === "STALE_BASE");
      if (!rebuild || !retryable || attempt === maxRebuilds) throw err;
      rebuilt = true;
      expected = undefined;
    }
  }
  throw new ReleaseError("CONFLICT", "exhausted rebuild attempts");
}

/**
 * Rollback writes a new manifest that points at an earlier validated release's
 * immutable index object. Old files are left in place.
 */
export async function rollbackRelease(
  storage: BrainStorage,
  targetVersion: number,
  options: { now?: string } = {},
): Promise<ValidatedRelease> {
  const targetName = manifestName(targetVersion);
  let targetManifest: ReleaseManifest;
  try {
    const parsed = await readJson(storage, targetName);
    if (!isManifest(parsed) || parsed.version !== targetVersion) {
      throw new ReleaseError("INVALID", `target manifest ${targetVersion} is invalid`);
    }
    targetManifest = parsed;
  } catch (err) {
    if (err instanceof ReleaseError) throw err;
    throw new ReleaseError("INVALID", `target manifest ${targetVersion} is unreadable`);
  }
  const target = await validateManifest(storage, targetManifest);

  const latest = await loadLatestRelease(storage);
  const listedMax = await listedMaxManifestVersion(storage);
  const nextVersion = Math.max(listedMax, latest?.manifest.version ?? 0) + 1;
  const manifest: ReleaseManifest = {
    schema: MANIFEST_SCHEMA,
    version: nextVersion,
    previousVersion: latest?.manifest.version ?? null,
    createdAt: options.now ?? new Date().toISOString(),
    kind: "rollback",
    rollbackOf: targetVersion,
    index: target.manifest.index,
    carriedForwardCount: target.entries.length,
  };
  await writeManifest(storage, manifest);
  const parsed = (await readJson(storage, manifestName(nextVersion))) as ReleaseManifest;
  return validateManifest(storage, parsed);
}
