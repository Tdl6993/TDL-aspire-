import {
  normalizeCaller,
  parseFrontMatter,
  visibleToCaller,
  type CallerRole,
} from "./audience.js";
import type { IndexEntry } from "./releases/types.js";
import { buildSnippet, scoreText, tokenize } from "./score.js";

export interface ReportDoc {
  id: string;
  title: string;
  path: string;
  body: string;
  source?: string;
  checkedAt?: string | null;
  authority?: IndexEntry["authority"];
  audience?: IndexEntry["audience"];
  kind?: string;
  staleAfterDays?: number;
  operational?: boolean;
  proof?: "verified" | "unknown";
  daily?: boolean;
  deleted?: boolean;
  accessRevoked?: boolean;
}

export interface KnowledgeRecord {
  id: string;
  title: string;
  body: string;
  source: string;
  checkedAt: string | null;
  authority: IndexEntry["authority"];
  audience: IndexEntry["audience"];
  kind: string;
  staleAfterDays: number;
  operational: boolean;
  proof: "verified" | "unknown";
  daily: boolean;
  deleted: boolean;
  accessRevoked: boolean;
}

export interface RetrieveHit {
  id: string;
  title: string;
  snippet: string;
  source: string;
  dateChecked: string | null;
  authority: string;
  audience: "team" | "owner";
  score: number;
  liveLookupNeeded: boolean;
  liveLookupReason: string | null;
  current: boolean;
}

export interface GapRecord {
  query: string;
  reason: string;
  recordedAt: string;
}

export interface RetrieveRequest {
  query: string;
  caller?: CallerRole | string;
  now?: string;
  limit?: number;
  snippetChars?: number;
}

export interface RetrieveResult {
  query: string;
  caller: CallerRole;
  searchedBrainFirst: true;
  hits: RetrieveHit[];
  hitCount: number;
  liveLookup: {
    needed: boolean;
    reason: string | null;
    scope: string | null;
  };
  gaps: GapRecord[];
}

export interface RetrieveCorpus {
  entries?: IndexEntry[];
  reports?: ReportDoc[];
}

const DEFAULT_STALE_DAYS = 14;
const OPERATIONAL_STALE_DAYS = 1;
export const DAILY_FRESHNESS_HOURS = 36;

const OPERATIONAL_QUERY =
  /\b(today|tonight|this morning|right now|currently|dispatch(?:ed)?|on[- ]call|open desk|crew(?:s)? (?:are|is)|live)\b/i;

export function reportToRecord(report: ReportDoc): KnowledgeRecord {
  const parsed = parseFrontMatter(report.body);
  const attrs = parsed.attrs;
  const title =
    report.title ||
    parsed.content.match(/^#\s+(.+)$/m)?.[1]?.trim() ||
    report.id;
  return {
    id: report.id,
    title,
    body: parsed.content || report.body,
    source: report.source || attrs.source || `report:${report.path || report.id}`,
    checkedAt: report.checkedAt ?? attrs.checkedAt ?? attrs.checked_at ?? null,
    authority: (report.authority ||
      attrs.authority ||
      "unknown") as IndexEntry["authority"],
    audience: (report.audience || attrs.audience || "unknown") as IndexEntry["audience"],
    kind: report.kind || attrs.kind || "document",
    staleAfterDays: report.staleAfterDays ?? numOr(attrs.staleAfterDays, DEFAULT_STALE_DAYS),
    operational:
      report.operational ??
      (attrs.operational === "true" ||
        (report.kind || attrs.kind) === "operational"),
    proof: report.proof === "verified" || attrs.proof === "verified" ? "verified" : "unknown",
    daily:
      report.daily ??
      (attrs.daily === "true" ||
        String(report.source || attrs.source || `report:${report.path || report.id}`).startsWith(
          "report:",
        )),
    deleted: Boolean(report.deleted) || attrs.deleted === "true",
    accessRevoked: Boolean(report.accessRevoked) || attrs.accessRevoked === "true",
  };
}

export function entryToRecord(entry: IndexEntry): KnowledgeRecord {
  return {
    id: entry.id,
    title: entry.title,
    body: entry.body,
    source: entry.source,
    checkedAt: entry.checkedAt,
    authority: entry.authority,
    audience: entry.audience,
    kind: entry.kind,
    staleAfterDays: entry.staleAfterDays ?? DEFAULT_STALE_DAYS,
    operational: Boolean(entry.operational) || entry.kind === "operational",
    proof: entry.proof === "verified" ? "verified" : "unknown",
    daily: Boolean(entry.daily) || String(entry.source ?? "").startsWith("report:"),
    deleted: Boolean(entry.deleted),
    accessRevoked: Boolean(entry.accessRevoked),
  };
}

function numOr(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const STRICT_ISO =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function timestampIssue(value: string | null, nowIso: string): string | null {
  if (!value) return "source date is unknown";
  if (!STRICT_ISO.test(value) || !Number.isFinite(Date.parse(value))) {
    return "source date is ambiguous";
  }
  if (!STRICT_ISO.test(nowIso) || !Number.isFinite(Date.parse(nowIso))) {
    return "source date is ambiguous";
  }
  if (Date.parse(value) > Date.parse(nowIso)) {
    return "source check is in the future";
  }
  return null;
}

function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return Number.POSITIVE_INFINITY;
  return (to - from) / (24 * 60 * 60 * 1000);
}

function hoursBetween(fromIso: string, toIso: string): number {
  return daysBetween(fromIso, toIso) * 24;
}

export function freshnessReason(
  record: KnowledgeRecord,
  query: string,
  nowIso: string,
): string | null {
  if (record.operational || OPERATIONAL_QUERY.test(query)) {
    return "operational fact needs a narrow live lookup";
  }
  const stamp = timestampIssue(record.checkedAt, nowIso);
  if (stamp) return stamp;
  const checkedAt = record.checkedAt as string;
  if (record.daily && hoursBetween(checkedAt, nowIso) > DAILY_FRESHNESS_HOURS) {
    return `daily source checked ${checkedAt} exceeds the 36-hour freshness cap`;
  }
  const limit = record.operational ? OPERATIONAL_STALE_DAYS : record.staleAfterDays;
  if (daysBetween(checkedAt, nowIso) > limit) {
    return `source checked ${checkedAt} is stale`;
  }
  return null;
}

function visibleRecord(record: KnowledgeRecord, caller: unknown): boolean {
  if (record.deleted || record.accessRevoked) return false;
  if (record.proof !== "verified") return false;
  return visibleToCaller(record.audience, caller);
}

function publicAudience(audience: IndexEntry["audience"]): "team" | "owner" {
  return audience === "owner" ? "owner" : "team";
}

/**
 * Single retrieval path for MCP, the search app, and the test harness.
 * Restricted records are removed before scoring, counting, snippets, or gaps.
 */
export function retrieve(
  corpus: RetrieveCorpus,
  request: RetrieveRequest,
  gapLog: GapRecord[] = [],
): RetrieveResult {
  const caller = normalizeCaller(request.caller ?? "unknown");
  const now = request.now ?? new Date().toISOString();
  const query = String(request.query ?? "").trim();
  const tokens = tokenize(query);
  const limit = request.limit ?? 8;
  const snippetChars = request.snippetChars ?? 220;

  const records: KnowledgeRecord[] = [
    ...(corpus.entries ?? []).map(entryToRecord),
    ...(corpus.reports ?? []).map(reportToRecord),
  ].filter((record) => visibleRecord(record, caller));

  const scored = records
    .map((record) => ({
      record,
      score: scoreText(
        { id: record.id, title: record.title, body: record.body },
        tokens,
      ),
    }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.record.id.localeCompare(b.record.id))
    .slice(0, limit);

  const hits: RetrieveHit[] = scored.map(({ record, score }) => {
    const reason = freshnessReason(record, query, now);
    return {
      id: record.id,
      title: record.title,
      snippet: buildSnippet(record.body, tokens, snippetChars),
      source: record.source,
      dateChecked: record.checkedAt,
      authority: record.authority,
      audience: publicAudience(record.audience),
      score,
      liveLookupNeeded: reason !== null,
      liveLookupReason: reason,
      current: reason === null,
    };
  });

  let liveNeeded = false;
  let liveReason: string | null = null;
  let liveScope: string | null = null;

  if (!query) {
    liveNeeded = false;
  } else if (hits.length === 0) {
    liveNeeded = true;
    liveReason = "no Brain match; narrow live lookup needed";
    liveScope = "query";
  } else if (hits[0]?.liveLookupNeeded) {
    liveNeeded = true;
    liveReason = hits[0].liveLookupReason ?? "stale or operational";
    liveScope = hits[0].id;
  } else if (OPERATIONAL_QUERY.test(query)) {
    liveNeeded = true;
    liveReason = "operational fact needs a narrow live lookup";
    liveScope = hits[0]?.id ?? "query";
  }

  const gaps: GapRecord[] = [];
  if (liveNeeded && liveReason) {
    const gap: GapRecord = {
      query,
      reason: liveReason,
      recordedAt: now,
    };
    gaps.push(gap);
    gapLog.push(gap);
  }

  return {
    query,
    caller,
    searchedBrainFirst: true,
    hits,
    hitCount: hits.length,
    liveLookup: {
      needed: liveNeeded,
      reason: liveReason,
      scope: liveScope,
    },
    gaps,
  };
}

/** Safe not-found text: never confirms that a restricted record exists. */
export function notFoundMessage(): string {
  return "No matching Brain record is available.";
}

export function getRecord(
  corpus: RetrieveCorpus,
  id: string,
  caller: CallerRole | string = "unknown",
): KnowledgeRecord | null {
  const role = normalizeCaller(caller);
  const records: KnowledgeRecord[] = [
    ...(corpus.entries ?? []).map(entryToRecord),
    ...(corpus.reports ?? []).map(reportToRecord),
  ];
  const found = records.find((r) => r.id === id);
  if (!found) return null;
  if (!visibleRecord(found, role)) return null;
  return found;
}
