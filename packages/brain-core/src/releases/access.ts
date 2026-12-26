import type { AccessDeletionState, IndexEntry, ProofState } from "./types.js";
import { normalizeEntry, normalizeProof } from "./artifacts.js";

export function emptyAccessState(): AccessDeletionState {
  return {
    schema: "tdl-brain-access/v1",
    version: 0,
    deletedIds: [],
    revokedIds: [],
    proofs: {},
  };
}

/**
 * Apply current deletion, revocation, and proof state. Missing proof stays
 * unknown. Rollback readers must use this overlay rather than treating an
 * older release as currently accessible.
 */
export function applyAccessOverlay(
  entries: IndexEntry[],
  state: AccessDeletionState | null | undefined,
): IndexEntry[] {
  const deleted = new Set(state?.deletedIds ?? []);
  const revoked = new Set(state?.revokedIds ?? []);
  const proofs = state?.proofs ?? {};

  return entries.map((raw) => {
    const entry = normalizeEntry(raw);
    // Current access evidence may restrict the entry. It cannot upgrade it.
    const proof: ProofState =
      normalizeProof(entry.proof) === "verified" &&
      (!state || state.version === 0 || normalizeProof(proofs[entry.id]) === "verified")
        ? "verified"
        : "unknown";
    const isDeleted = Boolean(entry.deleted) || deleted.has(entry.id);
    const isRevoked = Boolean(entry.accessRevoked) || revoked.has(entry.id);
    return {
      ...entry,
      deleted: isDeleted,
      accessRevoked: isRevoked,
      proof,
      audience: isRevoked || proof !== "verified" ? "unknown" : entry.audience,
    };
  });
}

export function currentEntries(entries: IndexEntry[]): IndexEntry[] {
  return entries.filter((e) => !e.deleted);
}
