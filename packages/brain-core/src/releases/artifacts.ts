import { normalizeAudience } from "../audience.js";
import { canonicalJson, sha256Hex, utf8Bytes } from "../storage/hash.js";
import type {
  IndexEntry,
  ProofState,
  ReviewArtifact,
  SearchArtifact,
} from "./types.js";

export function normalizeProof(value: unknown): ProofState {
  return value === "verified" ? "verified" : "unknown";
}

export function normalizeEntry(entry: IndexEntry): IndexEntry {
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
    revision: Number.isInteger(entry.revision) && (entry.revision ?? 0) > 0 ? entry.revision : 1,
    baseRevision: entry.baseRevision,
    deleted: Boolean(entry.deleted),
    accessRevoked: Boolean(entry.accessRevoked),
    proof: normalizeProof(entry.proof),
    daily: Boolean(entry.daily) || String(entry.source ?? "").startsWith("report:"),
  };
}

export function renderSearchArtifact(entries: IndexEntry[]): SearchArtifact {
  const records = entries
    .map(normalizeEntry)
    .filter((e) => !e.deleted && !e.accessRevoked && e.proof === "verified")
    .map((e) => ({
      id: e.id,
      title: e.title,
      body: e.body,
      source: e.source,
      checkedAt: e.checkedAt,
      authority: e.authority,
      audience: e.audience,
      revision: e.revision ?? 1,
      proof: e.proof ?? "unknown",
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { schema: "tdl-brain-search/v1", records };
}

export function renderReviewArtifact(entries: IndexEntry[]): ReviewArtifact {
  const rows = entries
    .map(normalizeEntry)
    .map((e) => ({
      id: e.id,
      revision: e.revision ?? 1,
      audience: e.audience,
      deleted: Boolean(e.deleted),
      accessRevoked: Boolean(e.accessRevoked),
      proof: e.proof ?? "unknown",
      checkedAt: e.checkedAt,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { schema: "tdl-brain-review/v1", entries: rows };
}

export function artifactBytes(value: unknown): Uint8Array {
  return utf8Bytes(canonicalJson(value));
}

export function artifactDigest(value: unknown): { bytes: Uint8Array; sha256: string } {
  const bytes = artifactBytes(value);
  return { bytes, sha256: sha256Hex(bytes) };
}

export function indexBytes(entries: IndexEntry[]): Uint8Array {
  return utf8Bytes(
    canonicalJson({
      schema: "tdl-brain-index/v1",
      entries: entries.map(normalizeEntry).sort((a, b) => a.id.localeCompare(b.id)),
    }),
  );
}
