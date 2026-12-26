/**
 * Minimal object storage used for Brain index releases.
 *
 * The live store is expected to support only:
 *   (a) create-only write of a new name (server refuses if the name exists)
 *   (b) read by name
 *   (c) list a folder with id, size, modified time, and entity tag
 *
 * There is no conditional overwrite (If-Match) and no requirement to delete.
 */

export interface StoredObject {
  name: string;
  id: string;
  size: number;
  modifiedAt: string;
  etag: string;
}

export class AlreadyExistsError extends Error {
  readonly code = "ALREADY_EXISTS";
  constructor(readonly objectName: string) {
    super(`create-only storage refused existing name: ${objectName}`);
    this.name = "AlreadyExistsError";
  }
}

export class NotFoundError extends Error {
  readonly code = "NOT_FOUND";
  constructor(readonly objectName: string) {
    super(`object not found: ${objectName}`);
    this.name = "NotFoundError";
  }
}

export class InjectedFailureError extends Error {
  readonly code = "INJECTED_FAILURE";
  constructor(
    readonly step: string,
    message?: string,
  ) {
    super(message ?? `injected failure at ${step}`);
    this.name = "InjectedFailureError";
  }
}

export interface BrainStorage {
  /** Create a new object. Must fail if `name` already exists. Never overwrite. */
  create(name: string, bytes: Uint8Array): Promise<StoredObject>;
  read(name: string): Promise<Uint8Array>;
  list(prefix?: string): Promise<StoredObject[]>;
}

export type FailureHook =
  | { at: "before-create"; name?: string; mode: "crash" }
  | { at: "after-create"; name?: string; mode: "crash" | "corrupt" | "partial" }
  | { at: "before-read"; name?: string; mode: "crash" }
  | { at: "list"; mode: "stale"; hideNames?: string[]; hideNewest?: number };

export interface FailurePlan {
  hooks: FailureHook[];
}

export function matchesName(pattern: string | undefined, name: string): boolean {
  if (!pattern) return true;
  if (pattern.endsWith("*")) return name.startsWith(pattern.slice(0, -1));
  return name === pattern;
}
