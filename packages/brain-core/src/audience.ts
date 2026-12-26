/**
 * Audience and caller permission.
 * Unknown audience or unknown caller permission is treated as restricted.
 */

export type Audience = "team" | "owner" | "unknown";
export type CallerRole = "team" | "owner" | "unknown";

export function normalizeAudience(value: unknown): Audience {
  if (value === "team" || value === "owner") return value;
  return "unknown";
}

export function normalizeCaller(value: unknown): CallerRole {
  if (value === "team" || value === "owner") return value;
  return "unknown";
}

/** Restricted material is owner-only or unclassified. */
export function isRestrictedAudience(audience: unknown): boolean {
  return normalizeAudience(audience) !== "team";
}

/**
 * Team and unknown callers may only see team-audience records.
 * Owner callers may see team and owner records, but not unclassified ones.
 */
export function visibleToCaller(audience: unknown, caller: unknown): boolean {
  const aud = normalizeAudience(audience);
  const role = normalizeCaller(caller);
  if (role === "owner") return aud === "team" || aud === "owner";
  return aud === "team";
}

export function parseFrontMatter(body: string): {
  attrs: Record<string, string>;
  content: string;
} {
  const match = body.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!match) return { attrs: {}, content: body };
  const attrs: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    attrs[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, "");
  }
  return { attrs, content: match[2] ?? "" };
}
