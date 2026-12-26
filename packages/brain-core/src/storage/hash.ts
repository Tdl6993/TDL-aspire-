import { createHash } from "node:crypto";

export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/** Deterministic JSON with sorted object keys for checksums. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      out[key] = sortValue(obj[key]);
    }
    return out;
  }
  return value;
}

export function padVersion(version: number): string {
  return String(version).padStart(8, "0");
}

export function manifestName(version: number): string {
  return `manifests/${padVersion(version)}.json`;
}

export function parseManifestVersion(name: string): number | null {
  const m = name.replace(/\\/g, "/").match(/^manifests\/(\d{8})\.json$/);
  if (!m) return null;
  return Number(m[1]);
}
