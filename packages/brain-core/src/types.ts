/** Entity kinds recognized by the TDL Brain. */
export type EntityKind =
  | "person"
  | "org"
  | "property"
  | "deal"
  | "job"
  | "commitment"
  | "decision"
  | "document"
  | "message"
  | "meeting"
  | "thought";

/** A markdown page loaded from the brain corpus. */
export interface BrainPage {
  id: string;
  title: string;
  path: string;
  kind?: EntityKind | string;
  body: string;
  headings?: string[];
  tags?: string[];
  updatedAt?: string;
  audience?: string;
  authority?: string;
  checkedAt?: string | null;
  source?: string;
  operational?: boolean;
  /** Estimated token count (~4 chars/token). */
  tokens?: number;
}

/** A single search result hit. */
export interface SearchHit {
  pageId: string;
  title: string;
  path: string;
  score: number;
  snippet: string;
  kind?: EntityKind | string;
}

/** Apex-style daily/session briefing. */
export interface Briefing {
  say: string[];
  holds: string[];
  open_commitments: string[];
  important_topics: string[];
  search_tips: string[];
  as_of?: string;
  sources_used?: string[];
}

/** A durable memory fact stored as JSONL. */
export interface MemoryFact {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  tags?: string[];
  source?: string;
  /** Soft-deleted facts stay in the log but are ignored when loading. */
  forgotten?: boolean;
}

/** A detected change between two corpus snapshots. */
export interface ChangeEvent {
  type: "added" | "changed" | "removed";
  path: string;
  pageId?: string;
  title?: string;
  detail?: string;
}

/** A privacy scan finding. */
export interface PrivacyFinding {
  rule: string;
  severity: "block" | "warn";
  message: string;
  match?: string;
  start?: number;
  end?: number;
}

/** Options for keyword search. */
export interface SearchOptions {
  query: string;
  kinds?: Array<EntityKind | string>;
  limit?: number;
  /** Soft cap on total returned snippet tokens (~4 chars/token). */
  tokenBudget?: number;
}

/** Snapshot of page content hashes/metadata for change detection. */
export interface PageSnapshot {
  path: string;
  pageId?: string;
  title?: string;
  hash: string;
  mtime?: string;
}
