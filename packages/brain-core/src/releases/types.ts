import type { Audience } from "../audience.js";

export type AuthorityLevel =
  | "approved"
  | "decision"
  | "operational"
  | "historical"
  | "unverified"
  | "unknown";

export type ProofState = "verified" | "unknown";

export interface IndexEntry {
  id: string;
  title: string;
  body: string;
  source: string;
  /** ISO timestamp when the fact was last checked. Null means unknown. */
  checkedAt: string | null;
  authority: AuthorityLevel;
  audience: Audience;
  kind: string;
  staleAfterDays?: number;
  operational?: boolean;
  /** Monotonic revision for same-id updates, deletions, and access changes. */
  revision?: number;
  /** Required when updating, deleting, or revoking an existing id. */
  baseRevision?: number;
  deleted?: boolean;
  accessRevoked?: boolean;
  /** Missing proof is treated as unknown. */
  proof?: ProofState;
  daily?: boolean;
}

export interface IndexBlob {
  schema: "tdl-brain-index/v1";
  entries: IndexEntry[];
}

export interface ManifestFileRef {
  name: string;
  sha256: string;
  size: number;
  entryCount: number;
}

export interface ReleaseManifest {
  schema: "tdl-brain-manifest/v2";
  version: number;
  previousVersion: number | null;
  createdAt: string;
  kind: "commit" | "rollback";
  rollbackOf: number | null;
  index: ManifestFileRef;
  search: ManifestFileRef;
  review: ManifestFileRef;
  carriedForwardCount: number;
}

export interface SearchArtifact {
  schema: "tdl-brain-search/v1";
  records: Array<{
    id: string;
    title: string;
    body: string;
    source: string;
    checkedAt: string | null;
    authority: AuthorityLevel;
    audience: Audience;
    revision: number;
    proof: ProofState;
  }>;
}

export interface ReviewArtifact {
  schema: "tdl-brain-review/v1";
  entries: Array<{
    id: string;
    revision: number;
    audience: Audience;
    deleted: boolean;
    accessRevoked: boolean;
    proof: ProofState;
    checkedAt: string | null;
  }>;
}

export interface AccessDeletionState {
  schema: "tdl-brain-access/v1";
  version: number;
  deletedIds: string[];
  revokedIds: string[];
  proofs: Record<string, ProofState>;
}

export interface ValidatedRelease {
  manifest: ReleaseManifest;
  entries: IndexEntry[];
  indexSha256: string;
  searchSha256: string;
  reviewSha256: string;
}

export class ReleaseError extends Error {
  constructor(
    readonly code:
      | "STALE_BASE"
      | "CONFLICT"
      | "VERIFY_FAILED"
      | "NO_RELEASE"
      | "INVALID"
      | "SAME_ID_CONFLICT"
      | "REVISION_REQUIRED"
      | "ACCESS_STATE_INVALID",
    message: string,
  ) {
    super(message);
    this.name = "ReleaseError";
  }
}
