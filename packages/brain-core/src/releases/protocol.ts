import { randomUUID } from "node:crypto";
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
import { applyAccessOverlay, currentEntries, emptyAccessState } from "./access.js";
import {
  artifactDigest,
  indexBytes,
  normalizeEntry,
  renderReviewArtifact,
  renderSearchArtifact,
} from "./artifacts.js";
import {
  ReleaseError,
  type AccessDeletionState,
  type IndexEntry,
  type ReleaseManifest,
  type ValidatedRelease,
} from "./types.js";

const INDEX_SCHEMA = "tdl-brain-index/v1" as const;
const MANIFEST_SCHEMA = "tdl-brain-manifest/v2" as const;
const ACCESS_SCHEMA = "tdl-brain-access/v1" as const;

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

export interface LoadOptions {
  accessState?: AccessDeletionState | null;
}

function entryFingerprint(entry: IndexEntry): string {
  const n = normalizeEntry(entry);
  return canonicalJson({
    id: n.id,
    title: n.title,
    body: n.body,
    source: n.source,
    checkedAt: n.checkedAt,
    authority: n.authority,
    audience: n.audience,
    kind: n.kind,
    deleted: n.deleted,
    accessRevoked: n.accessRevoked,
    proof: n.proof,
    staleAfterDays: n.staleAfterDays ?? null,
    operational: Boolean(n.operational),
    daily: Boolean(n.daily),
  });
}

function audienceRank(entry: IndexEntry): number {
  const n = normalizeEntry(entry);
  if (n.deleted || n.accessRevoked || n.proof !== "verified" || n.audience === "unknown") return 0;
  if (n.audience === "owner") return 1;
  return 2;
}

export function widensRestrictions(older: IndexEntry[], newer: IndexEntry[]): boolean {
  const next = new Map(newer.map((e) => [e.id, normalizeEntry(e)]));
  for (const raw of older) {
    const prev = normalizeEntry(raw);
    const current = next.get(prev.id);
    if (!current) {
      if (audienceRank(prev) > 0) return true;
      continue;
    }
    if (audienceRank(prev) > audienceRank(current)) return true;
    if (!prev.deleted && current.deleted) return true;
    if (!prev.accessRevoked && current.accessRevoked) return true;
    if (prev.proof === "verified" && current.proof !== "verified") return true;
  }
  return false;
}

function assertUniqueIncoming(incoming: IndexEntry[]): IndexEntry[] {
  const byId = new Map<string, IndexEntry>();
  for (const raw of incoming) {
    const entry = normalizeEntry(raw);
    const existing = byId.get(entry.id);
    if (!existing) {
      byId.set(entry.id, raw);
      continue;
    }
    if (!sameContent(existing, entry) || Boolean(existing.deleted) !== Boolean(entry.deleted) || Boolean(existing.accessRevoked) !== Boolean(entry.accessRevoked)) {
      throw new ReleaseError(
        "SAME_ID_CONFLICT",
        `batch contains conflicting versions of ${entry.id}`,
      );
    }
  }
  return [...byId.values()];
}

function sameContent(a: IndexEntry, b: IndexEntry): boolean {
  return entryFingerprint(a) === entryFingerprint(b);
}

export function mergeEntries(
  previous: IndexEntry[],
  incoming: IndexEntry[],
): { entries: IndexEntry[]; carriedForwardCount: number } {
  incoming = assertUniqueIncoming(incoming);
  assertIncomingCompatible(previous, incoming);
  const byId = new Map<string, IndexEntry>();
  for (const entry of previous) byId.set(entry.id, normalizeEntry(entry));
  const previousIds = new Set(byId.keys());
  for (const raw of incoming) {
    const entry = normalizeEntry(raw);
    const existing = byId.get(entry.id);
    if (!existing) {
      byId.set(entry.id, { ...entry, revision: entry.revision ?? 1, baseRevision: undefined });
      continue;
    }
    if (sameContent(existing, entry) && !entry.deleted && !entry.accessRevoked) {
      continue;
    }
    byId.set(entry.id, {
      ...entry,
      revision: (existing.revision ?? 1) + 1,
      baseRevision: undefined,
    });
  }
  const entries = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  const incomingIds = new Set(incoming.map((e) => e.id));
  const carriedForwardCount = [...previousIds].filter((id) => !incomingIds.has(id)).length;
  return { entries, carriedForwardCount };
}

export function assertIncomingCompatible(previous: IndexEntry[], incoming: IndexEntry[]): void {
  const byId = new Map(previous.map((e) => [e.id, normalizeEntry(e)]));
  for (const raw of incoming) {
    const entry = normalizeEntry(raw);
    const existing = byId.get(entry.id);
    if (!existing) continue;
    if (sameContent(existing, entry) && !raw.deleted && !raw.accessRevoked) continue;
    if (raw.baseRevision === undefined) {
      throw new ReleaseError(
        "REVISION_REQUIRED",
        `same-id update, deletion, or access change for ${entry.id} requires baseRevision`,
      );
    }
    if (raw.baseRevision !== (existing.revision ?? 1)) {
      throw new ReleaseError(
        "SAME_ID_CONFLICT",
        `revision conflict for ${entry.id}: expected base ${raw.baseRevision} but current is ${existing.revision ?? 1}`,
      );
    }
  }
}

export function isDisjointEdit(previous: IndexEntry[], incoming: IndexEntry[]): boolean {
  const byId = new Map(previous.map((e) => [e.id, normalizeEntry(e)]));
  for (const raw of incoming) {
    const existing = byId.get(raw.id);
    if (!existing) continue;
    if (raw.deleted || raw.accessRevoked) return false;
    if (!sameContent(existing, raw)) return false;
  }
  return true;
}

function indexObjectName(sha256: string): string {
  return `objects/index/${sha256}.json`;
}

function searchObjectName(sha256: string): string {
  return `objects/search/${sha256}.json`;
}

function reviewObjectName(sha256: string): string {
  return `objects/review/${sha256}.json`;
}

function accessName(version: number): string {
  return `access/${String(version).padStart(8, "0")}.json`;
}

async function readJson(storage: BrainStorage, name: string): Promise<unknown> {
  const bytes = await storage.read(name);
  return JSON.parse(bytesToUtf8(bytes)) as unknown;
}

function isFileRef(value: unknown): value is ReleaseManifest["index"] {
  if (!value || typeof value !== "object") return false;
  const ref = value as ReleaseManifest["index"];
  return (
    typeof ref.name === "string" &&
    typeof ref.sha256 === "string" &&
    typeof ref.size === "number" &&
    typeof ref.entryCount === "number"
  );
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
    isFileRef(m.index) &&
    isFileRef(m.search) &&
    isFileRef(m.review)
  );
}

async function verifyBoundObject(
  storage: BrainStorage,
  ref: ReleaseManifest["index"],
  label: string,
): Promise<Uint8Array> {
  let bytes: Uint8Array;
  try {
    bytes = await storage.read(ref.name);
  } catch (err) {
    if (err instanceof NotFoundError) {
      throw new ReleaseError("VERIFY_FAILED", `${label} object missing: ${ref.name}`);
    }
    throw err;
  }
  if (bytes.byteLength !== ref.size) {
    throw new ReleaseError("VERIFY_FAILED", `${label} size mismatch for ${ref.name}`);
  }
  if (sha256Hex(bytes) !== ref.sha256) {
    throw new ReleaseError("VERIFY_FAILED", `${label} checksum mismatch for ${ref.name}`);
  }
  return bytes;
}

async function verifyIndexBlob(
  storage: BrainStorage,
  ref: ReleaseManifest["index"],
): Promise<IndexEntry[]> {
  const bytes = await verifyBoundObject(storage, ref, "index");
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
  const searchBytes = await verifyBoundObject(storage, manifest.search, "search");
  const reviewBytes = await verifyBoundObject(storage, manifest.review, "review");

  const expectedSearch = artifactDigest(renderSearchArtifact(entries));
  const expectedReview = artifactDigest(renderReviewArtifact(entries));
  if (
    searchBytes.byteLength !== expectedSearch.bytes.byteLength ||
    sha256Hex(searchBytes) !== expectedSearch.sha256
  ) {
    throw new ReleaseError("VERIFY_FAILED", "search artifact is not bound to the verified index");
  }
  if (
    reviewBytes.byteLength !== expectedReview.bytes.byteLength ||
    sha256Hex(reviewBytes) !== expectedReview.sha256
  ) {
    throw new ReleaseError("VERIFY_FAILED", "review artifact is not bound to the verified index");
  }

  return {
    manifest,
    entries,
    indexSha256: manifest.index.sha256,
    searchSha256: manifest.search.sha256,
    reviewSha256: manifest.review.sha256,
  };
}

async function discoverManifestVersions(storage: BrainStorage): Promise<number[]> {
  const listed = await storage.list("manifests/");
  const found = new Set<number>();
  for (const file of listed) {
    const v = parseManifestVersion(file.name);
    if (!v) throw new ReleaseError("VERIFY_FAILED", "unrecognized manifest version");
    found.add(v);
  }
  const first = (found.size ? Math.max(...found) : 0) + 1;
  for (let i = 0; ; i++) {
    const probe = first + i;
    if (i >= 32 || probe > 99_999_999) {
      throw new ReleaseError("VERIFY_FAILED", "latest manifest version unconfirmed");
    }
    try {
      await storage.read(manifestName(probe));
      found.add(probe);
    } catch (err) {
      if (err instanceof NotFoundError) break;
      throw new ReleaseError("VERIFY_FAILED", "manifest version probe failed");
    }
  }
  return [...found].sort((a, b) => b - a);
}

function parseAccessVersion(name: string): number | null {
  const m = name.replace(/\\/g, "/").match(/^access\/(\d{8})\.json$/);
  if (!m) return null;
  return Number(m[1]);
}

async function discoverAccessVersions(storage: BrainStorage): Promise<number[]> {
  const listed = await storage.list("access/");
  const found = new Set<number>();
  for (const file of listed) {
    const v = parseAccessVersion(file.name);
    if (!v) throw new ReleaseError("ACCESS_STATE_INVALID", "unrecognized access version");
    found.add(v);
  }
  const first = (found.size ? Math.max(...found) : 0) + 1;
  // Listing may lag. A read error is not evidence of absence, and reaching
  // the probe bound does not prove we reached the newest version.
  for (let i = 0; ; i++) {
    const probe = first + i;
    if (i >= 32 || probe > 99_999_999) {
      throw new ReleaseError("ACCESS_STATE_INVALID", "latest access version unconfirmed");
    }
    try {
      await storage.read(accessName(probe));
      found.add(probe);
    } catch (err) {
      if (err instanceof NotFoundError) break;
      throw new ReleaseError("ACCESS_STATE_INVALID", "access version probe failed");
    }
  }
  return [...found].sort((a, b) => b - a);
}

export async function loadLatestAccessState(
  storage: BrainStorage,
): Promise<AccessDeletionState> {
  const versions = await discoverAccessVersions(storage);
  if (versions.length === 0) return emptyAccessState();

  const version = versions[0]!;
  const name = accessName(version);
  let parsed: unknown;
  try {
    const bytes = await storage.read(name);
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (err) {
    throw new ReleaseError(
      "ACCESS_STATE_INVALID",
      `newest access state ${name} is unreadable or corrupt`,
    );
  }
  const state = parsed as AccessDeletionState;
  if (
    !state ||
    state.schema !== ACCESS_SCHEMA ||
    state.version !== version ||
    !Array.isArray(state.deletedIds) ||
    !Array.isArray(state.revokedIds) ||
    !state.proofs ||
    typeof state.proofs !== "object" || Array.isArray(state.proofs) ||
    ![...state.deletedIds, ...state.revokedIds].every((id) => typeof id === "string" && id.trim()) ||
    !Object.values(state.proofs).every((v) => v === "verified" || v === "unknown")
  ) {
    throw new ReleaseError(
      "ACCESS_STATE_INVALID",
      `newest access state ${name} failed schema or version validation`,
    );
  }
  return state;
}

function assertAccessUpdate(next: Omit<AccessDeletionState, "schema" | "version">): void {
  if (!Array.isArray(next.deletedIds) || !Array.isArray(next.revokedIds) || !next.proofs || typeof next.proofs !== "object" || Array.isArray(next.proofs)) {
    throw new ReleaseError("ACCESS_STATE_INVALID", "permission update failed schema validation");
  }
  if (![...next.deletedIds, ...next.revokedIds].every((id) => typeof id === "string" && id.trim())) {
    throw new ReleaseError("ACCESS_STATE_INVALID", "permission update has an invalid id");
  }
  if (!Object.values(next.proofs).every((v) => v === "verified" || v === "unknown")) {
    throw new ReleaseError("ACCESS_STATE_INVALID", "permission update has an invalid proof");
  }
}

export async function publishAccessState(
  storage: BrainStorage,
  next: Omit<AccessDeletionState, "schema" | "version">,
): Promise<AccessDeletionState> {
  assertAccessUpdate(next);
  const current = await loadLatestAccessState(storage);
  const state: AccessDeletionState = {
    schema: ACCESS_SCHEMA,
    version: current.version + 1,
    deletedIds: [...new Set(next.deletedIds)].sort(),
    revokedIds: [...new Set(next.revokedIds)].sort(),
    proofs: { ...next.proofs },
  };
  assertAccessUpdate(state);
  await storage.create(accessName(state.version), utf8Bytes(canonicalJson(state)));
  return state;
}

async function overlayRelease(
  storage: BrainStorage,
  release: ValidatedRelease,
  options: LoadOptions = {},
): Promise<ValidatedRelease> {
  const access = await loadLatestAccessState(storage);
  if (options.accessState !== undefined &&
      canonicalJson(options.accessState ?? emptyAccessState()) !== canonicalJson(access)) {
    throw new ReleaseError("STALE_BASE", "provided access snapshot differs from storage");
  }
  const entries = currentEntries(applyAccessOverlay(release.entries, access));
  return { ...release, entries };
}

async function loadLatestStoredRelease(
  storage: BrainStorage,
): Promise<ValidatedRelease | null> {
  const versions = await discoverManifestVersions(storage);

  if (versions.length === 0) return null;
  const version = versions[0]!;
  const name = manifestName(version);
  try {
    const parsed = await readJson(storage, name);
    if (!isManifest(parsed) || parsed.version !== version) {
      throw new ReleaseError("VERIFY_FAILED", `newest manifest ${name} is invalid`);
    }
    return await validateManifest(storage, parsed);
  } catch (err) {
    if (err instanceof InjectedFailureError) throw err;
    if (err instanceof ReleaseError) throw err;
    throw new ReleaseError(
      "VERIFY_FAILED",
      `newest release ${name} is damaged; refusing fallback to older material`,
    );
  }
}

/**
 * Readers take the highest manifest that fully validates index, search, and
 * review artifacts together. Current access and deletion state is applied
 * even when the manifest is a rollback.
 */
export async function loadLatestRelease(
  storage: BrainStorage,
  options: LoadOptions = {},
): Promise<ValidatedRelease | null> {
  const stored = await loadLatestStoredRelease(storage);
  if (!stored) return null;
  return overlayRelease(storage, stored, options);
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

async function ensureObject(
  storage: BrainStorage,
  preferred: string,
  bytes: Uint8Array,
  sha256: string,
  folder: string,
): Promise<{ name: string; sha256: string; size: number }> {
  const tryCreate = async (name: string): Promise<boolean> => {
    try {
      await storage.create(name, bytes);
    } catch (err) {
      if (!(err instanceof AlreadyExistsError)) throw err;
    }
    return readBackMatches(storage, name, bytes, sha256);
  };

  if (await tryCreate(preferred)) {
    return { name: preferred, sha256, size: bytes.byteLength };
  }

  const fallback = `${folder}/${sha256}.${randomUUID()}.json`;
  if (await tryCreate(fallback)) {
    return { name: fallback, sha256, size: bytes.byteLength };
  }

  throw new ReleaseError(
    "VERIFY_FAILED",
    `read-back failed for ${preferred}; refusing to commit a manifest`,
  );
}

async function ensureReleaseObjects(
  storage: BrainStorage,
  entries: IndexEntry[],
): Promise<{
  index: ReleaseManifest["index"];
  search: ReleaseManifest["search"];
  review: ReleaseManifest["review"];
}> {
  const idxBytes = indexBytes(entries);
  const idxSha = sha256Hex(idxBytes);
  const search = artifactDigest(renderSearchArtifact(entries));
  const review = artifactDigest(renderReviewArtifact(entries));

  const indexObj = await ensureObject(
    storage,
    indexObjectName(idxSha),
    idxBytes,
    idxSha,
    "objects/index",
  );
  const searchObj = await ensureObject(
    storage,
    searchObjectName(search.sha256),
    search.bytes,
    search.sha256,
    "objects/search",
  );
  const reviewObj = await ensureObject(
    storage,
    reviewObjectName(review.sha256),
    review.bytes,
    review.sha256,
    "objects/review",
  );

  return {
    index: { ...indexObj, entryCount: entries.length },
    search: { ...searchObj, entryCount: renderSearchArtifact(entries).records.length },
    review: { ...reviewObj, entryCount: entries.length },
  };
}

async function writeManifest(
  storage: BrainStorage,
  manifest: ReleaseManifest,
): Promise<void> {
  // Check immediately before the immutable write, as well as on readback.
  await loadLatestAccessState(storage);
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

export async function commitRelease(
  storage: BrainStorage,
  incoming: IndexEntry[],
  options: PublishOptions = {},
): Promise<PublishResult> {
  const latest = await loadLatestStoredRelease(storage);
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
    const current = await loadLatestRelease(storage);
    if (!current) {
      throw new ReleaseError("NO_RELEASE", "committed state could not be read back");
    }
    return { release: current, rebuilt: false, idempotent: true };
  }

  const refs = await ensureReleaseObjects(storage, entries);

  const afterWrite = await loadLatestStoredRelease(storage);
  const afterVersion = afterWrite?.manifest.version ?? null;
  if (afterVersion !== baseVersion) {
    throw new ReleaseError(
      "STALE_BASE",
      `base moved from ${String(baseVersion)} to ${String(afterVersion)} during upload`,
    );
  }

  const listedMax = await listedMaxManifestVersion(storage);
  const nextVersion = Math.max(listedMax, baseVersion ?? 0) + 1;

  const beforeCommit = await loadLatestStoredRelease(storage);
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
    index: refs.index,
    search: refs.search,
    review: refs.review,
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

  // Re-read committed state. If a later writer narrowed access, return that
  // current release rather than this publisher's superseded copy.
  const committed = await loadLatestRelease(storage);
  if (!committed) {
    throw new ReleaseError("NO_RELEASE", "committed state could not be read back");
  }
  return { release: committed, rebuilt: false, idempotent: false };
}

/**
 * Publish incoming entries. An explicit expectedBaseVersion is never dropped.
 * Automatic rebuild is allowed only for strictly disjoint edits with no pin.
 */
export async function publishRelease(
  storage: BrainStorage,
  incoming: IndexEntry[],
  options: PublishOptions = {},
): Promise<PublishResult> {
  const pinned = options.expectedBaseVersion !== undefined;
  const rebuild = options.rebuildOnConflict !== false && !pinned;
  const maxRebuilds = options.maxRebuilds ?? 8;
  let rebuilt = false;
  const start = await loadLatestStoredRelease(storage);
  const startEntries = start?.entries ?? [];

  for (let attempt = 0; attempt <= maxRebuilds; attempt++) {
    try {
      const result = await commitRelease(storage, incoming, options);
      return { ...result, rebuilt };
    } catch (err) {
      const retryable =
        err instanceof ReleaseError &&
        (err.code === "CONFLICT" || err.code === "STALE_BASE");
      if (!rebuild || !retryable || attempt === maxRebuilds) throw err;

      const latest = await loadLatestStoredRelease(storage);
      const latestEntries = latest?.entries ?? [];
      if (!isDisjointEdit(latestEntries, incoming) || !isDisjointEdit(startEntries, incoming)) {
        throw new ReleaseError(
          "SAME_ID_CONFLICT",
          "rebuild refused: incoming edits are not disjoint from the new latest release",
        );
      }
      rebuilt = true;
    }
  }
  throw new ReleaseError("CONFLICT", "exhausted rebuild attempts");
}

/**
 * Rollback writes a new manifest that points at an earlier validated release's
 * immutable artifacts. Readers still recheck current access and deletion state.
 */
export async function rollbackRelease(
  storage: BrainStorage,
  targetVersion: number,
  options: { now?: string } = {},
): Promise<ValidatedRelease> {
  // Fail closed on the newest access state before any rollback manifest is written.
  await loadLatestAccessState(storage);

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

  const latest = await loadLatestStoredRelease(storage);
  const checkedVersion = latest?.manifest.version ?? 0;
  if (latest && widensRestrictions(target.entries, latest.entries)) {
    throw new ReleaseError(
      "INVALID",
      "rollback would undo a deletion, withdrawal, lost verification, or narrower audience",
    );
  }

  // Reserve only the direct successor of the version that was checked.
  const beforeReserve = await loadLatestStoredRelease(storage);
  if ((beforeReserve?.manifest.version ?? 0) !== checkedVersion) {
    throw new ReleaseError(
      "STALE_BASE",
      "rollback base moved after the restriction check",
    );
  }
  const nextVersion = checkedVersion + 1;
  const manifest: ReleaseManifest = {
    schema: MANIFEST_SCHEMA,
    version: nextVersion,
    previousVersion: latest?.manifest.version ?? null,
    createdAt: options.now ?? new Date().toISOString(),
    kind: "rollback",
    rollbackOf: targetVersion,
    index: target.manifest.index,
    search: target.manifest.search,
    review: target.manifest.review,
    carriedForwardCount: target.entries.length,
  };
  try {
    await writeManifest(storage, manifest);
  } catch (err) {
    if (err instanceof AlreadyExistsError) {
      throw new ReleaseError(
        "CONFLICT",
        `rollback successor ${manifestName(nextVersion)} already exists`,
      );
    }
    throw err;
  }

  const written = await readJson(storage, manifestName(nextVersion));
  if (
    !isManifest(written) ||
    written.version !== nextVersion ||
    written.kind !== "rollback" ||
    written.rollbackOf !== targetVersion ||
    written.index.sha256 !== target.manifest.index.sha256 ||
    written.search.sha256 !== target.manifest.search.sha256 ||
    written.review.sha256 !== target.manifest.review.sha256
  ) {
    throw new ReleaseError("VERIFY_FAILED", "rollback manifest read-back did not match");
  }
  await validateManifest(storage, written);

  const after = await loadLatestStoredRelease(storage);
  if (!after || after.manifest.version !== nextVersion) {
    throw new ReleaseError(
      "STALE_BASE",
      "rollback was superseded before it could be returned",
    );
  }
  if (widensRestrictions(target.entries, after.entries)) {
    throw new ReleaseError(
      "INVALID",
      "rollback would undo a deletion, withdrawal, lost verification, or narrower audience",
    );
  }
  const loaded = await loadLatestRelease(storage);
  if (!loaded || loaded.manifest.version !== nextVersion) {
    throw new ReleaseError("NO_RELEASE", "rollback committed state could not be read back");
  }
  return loaded;
}
