import type { Audience } from "../audience.js";

export type AuthorityLevel =
  | "approved"
  | "decision"
  | "operational"
  | "historical"
  | "unverified"
  | "unknown";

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
  schema: "tdl-brain-manifest/v1";
  version: number;
  previousVersion: number | null;
  createdAt: string;
  kind: "commit" | "rollback";
  rollbackOf: number | null;
  index: ManifestFileRef;
  carriedForwardCount: number;
}

export interface ValidatedRelease {
  manifest: ReleaseManifest;
  entries: IndexEntry[];
  indexSha256: string;
}

export class ReleaseError extends Error {
  constructor(
    readonly code:
      | "STALE_BASE"
      | "CONFLICT"
      | "VERIFY_FAILED"
      | "NO_RELEASE"
      | "INVALID",
    message: string,
  ) {
    super(message);
    this.name = "ReleaseError";
  }
}
