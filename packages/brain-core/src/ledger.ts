/**
 * Batch ingestion ledger.
 *
 * Counts stay separate. Unknown stays null rather than 0.
 * OCR verification is not ingestion.
 */

export const MAX_BATCH_SIZE = 20;
export const MAX_DAILY_ORIGINALS = 1000;
export const LEDGER_TIMEZONE = "America/New_York";

export type Count = number | null;

export type OriginalStatus =
  | "unknown"
  | "discovered"
  | "readable"
  | "unreadable"
  | "eligible"
  | "ineligible"
  | "screened"
  | "searchable"
  | "persisted"
  | "excluded"
  | "unresolved"
  | "in_flight";

export interface LedgerCounts {
  totalOriginals: Count;
  readableOriginals: Count;
  verifiedOcrCompanions: Count;
  eligible: Count;
  screened: Count;
  searchable: Count;
  persisted: Count;
  excluded: Count;
  unresolved: Count;
}

export interface OriginalRecord {
  id: string;
  status: OriginalStatus;
  readable: boolean | null;
  ocrCompanionVerified: boolean;
  eligible: boolean | null;
  screened: boolean;
  searchable: boolean;
  persisted: boolean;
  excluded: boolean;
  unresolved: boolean;
  firstSeenDay: string;
  updatedAt: string;
  checkNote?: string;
}

export interface LedgerState {
  originals: Record<string, OriginalRecord>;
  dailyAccepted: Record<string, string[]>;
  counted: {
    totalOriginals: boolean;
    readableOriginals: boolean;
    verifiedOcrCompanions: boolean;
    eligible: boolean;
    screened: boolean;
    searchable: boolean;
    persisted: boolean;
    excluded: boolean;
    unresolved: boolean;
  };
}

export class LedgerError extends Error {
  constructor(
    readonly code: "BATCH_TOO_LARGE" | "DAILY_LIMIT" | "ALREADY_FINISHED" | "CHECK_REQUIRED",
    message: string,
  ) {
    super(message);
    this.name = "LedgerError";
  }
}

const TERMINAL: OriginalStatus[] = ["persisted", "excluded", "ineligible", "unreadable"];
const UNCERTAIN: OriginalStatus[] = ["unresolved", "in_flight", "unknown"];

export function newYorkDay(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: LEDGER_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

export function emptyLedger(): LedgerState {
  return {
    originals: {},
    dailyAccepted: {},
    counted: {
      totalOriginals: false,
      readableOriginals: false,
      verifiedOcrCompanions: false,
      eligible: false,
      screened: false,
      searchable: false,
      persisted: false,
      excluded: false,
      unresolved: false,
    },
  };
}

export function ledgerCounts(state: LedgerState): LedgerCounts {
  const rows = Object.values(state.originals);
  const counted = state.counted;
  const n = (flag: boolean, value: number): Count => (flag ? value : null);
  return {
    totalOriginals: n(counted.totalOriginals, rows.length),
    readableOriginals: n(
      counted.readableOriginals,
      rows.filter((r) => r.readable === true).length,
    ),
    verifiedOcrCompanions: n(
      counted.verifiedOcrCompanions,
      rows.filter((r) => r.ocrCompanionVerified).length,
    ),
    eligible: n(counted.eligible, rows.filter((r) => r.eligible === true).length),
    screened: n(counted.screened, rows.filter((r) => r.screened).length),
    searchable: n(counted.searchable, rows.filter((r) => r.searchable).length),
    persisted: n(counted.persisted, rows.filter((r) => r.persisted).length),
    excluded: n(counted.excluded, rows.filter((r) => r.excluded).length),
    unresolved: n(counted.unresolved, rows.filter((r) => r.unresolved).length),
  };
}

function touch(state: LedgerState, id: string, now: string): OriginalRecord {
  const existing = state.originals[id];
  if (existing) return existing;
  const rec: OriginalRecord = {
    id,
    status: "discovered",
    readable: null,
    ocrCompanionVerified: false,
    eligible: null,
    screened: false,
    searchable: false,
    persisted: false,
    excluded: false,
    unresolved: false,
    firstSeenDay: newYorkDay(now),
    updatedAt: now,
  };
  state.originals[id] = rec;
  return rec;
}

export function isFinished(record: OriginalRecord): boolean {
  return TERMINAL.includes(record.status) || record.persisted || record.excluded;
}

export function isUncertain(record: OriginalRecord): boolean {
  return UNCERTAIN.includes(record.status) || record.unresolved;
}

/**
 * Accept a batch of unique original ids. Finished work is skipped.
 * Uncertain items must be checked before they can be replayed.
 */
export function acceptBatch(
  state: LedgerState,
  originalIds: string[],
  now: string,
): { accepted: string[]; skippedFinished: string[]; needsCheck: string[] } {
  if (originalIds.length > MAX_BATCH_SIZE) {
    throw new LedgerError(
      "BATCH_TOO_LARGE",
      `batch size ${originalIds.length} exceeds ${MAX_BATCH_SIZE}`,
    );
  }

  const day = newYorkDay(now);
  const acceptedToday = new Set(state.dailyAccepted[day] ?? []);
  const unique = [...new Set(originalIds)];
  const accepted: string[] = [];
  const skippedFinished: string[] = [];
  const needsCheck: string[] = [];

  for (const id of unique) {
    const existing = state.originals[id];
    if (existing && isFinished(existing)) {
      skippedFinished.push(id);
      continue;
    }
    if (existing && isUncertain(existing) && existing.status !== "discovered") {
      needsCheck.push(id);
      continue;
    }
    if (!acceptedToday.has(id) && acceptedToday.size >= MAX_DAILY_ORIGINALS) {
      throw new LedgerError(
        "DAILY_LIMIT",
        `daily unique original limit ${MAX_DAILY_ORIGINALS} reached for ${day}`,
      );
    }
    const rec = touch(state, id, now);
    rec.status = rec.status === "unknown" ? "discovered" : rec.status;
    rec.updatedAt = now;
    if (!acceptedToday.has(id)) {
      acceptedToday.add(id);
    }
    accepted.push(id);
  }

  state.dailyAccepted[day] = [...acceptedToday];
  state.counted.totalOriginals = true;
  return { accepted, skippedFinished, needsCheck };
}

/** Inspect an uncertain item before any replay. */
export function checkUncertain(
  state: LedgerState,
  id: string,
  observation: { persisted?: boolean; searchable?: boolean; note?: string },
  now: string,
): OriginalRecord {
  const rec = state.originals[id];
  if (!rec) {
    throw new LedgerError("CHECK_REQUIRED", `unknown original ${id} must be discovered first`);
  }
  rec.checkNote = observation.note ?? "checked";
  rec.updatedAt = now;
  if (observation.persisted) {
    rec.persisted = true;
    rec.searchable = observation.searchable ?? rec.searchable;
    rec.status = "persisted";
    rec.unresolved = false;
    state.counted.persisted = true;
    if (rec.searchable) state.counted.searchable = true;
    return rec;
  }
  rec.unresolved = false;
  rec.status = rec.readable ? "readable" : "discovered";
  return rec;
}

export function markReadable(state: LedgerState, id: string, readable: boolean, now: string): void {
  const rec = touch(state, id, now);
  rec.readable = readable;
  rec.status = readable ? "readable" : "unreadable";
  rec.updatedAt = now;
  state.counted.readableOriginals = true;
  state.counted.totalOriginals = true;
}

/** OCR companion verified. Does not mark the original ingested, searchable, or persisted. */
export function markOcrCompanionVerified(state: LedgerState, id: string, now: string): void {
  const rec = touch(state, id, now);
  rec.ocrCompanionVerified = true;
  rec.updatedAt = now;
  state.counted.verifiedOcrCompanions = true;
}

export function markEligible(state: LedgerState, id: string, eligible: boolean, now: string): void {
  const rec = touch(state, id, now);
  rec.eligible = eligible;
  rec.status = eligible ? "eligible" : "ineligible";
  rec.updatedAt = now;
  state.counted.eligible = true;
}

export function markScreened(state: LedgerState, id: string, now: string): void {
  const rec = touch(state, id, now);
  rec.screened = true;
  rec.status = "screened";
  rec.updatedAt = now;
  state.counted.screened = true;
}

export function markSearchable(state: LedgerState, id: string, now: string): void {
  const rec = touch(state, id, now);
  rec.searchable = true;
  rec.status = "searchable";
  rec.updatedAt = now;
  state.counted.searchable = true;
}

export function markPersisted(state: LedgerState, id: string, now: string): void {
  const rec = touch(state, id, now);
  rec.persisted = true;
  rec.searchable = true;
  rec.status = "persisted";
  rec.unresolved = false;
  rec.updatedAt = now;
  state.counted.persisted = true;
  state.counted.searchable = true;
}

export function markExcluded(state: LedgerState, id: string, now: string): void {
  const rec = touch(state, id, now);
  rec.excluded = true;
  rec.status = "excluded";
  rec.unresolved = false;
  rec.updatedAt = now;
  state.counted.excluded = true;
}

export function markUnresolved(state: LedgerState, id: string, now: string): void {
  const rec = touch(state, id, now);
  rec.unresolved = true;
  rec.status = "unresolved";
  rec.updatedAt = now;
  state.counted.unresolved = true;
}

export function markInFlight(state: LedgerState, id: string, now: string): void {
  const rec = touch(state, id, now);
  rec.status = "in_flight";
  rec.updatedAt = now;
}

export function assertReplayAllowed(state: LedgerState, id: string): void {
  const rec = state.originals[id];
  if (!rec) return;
  if (isFinished(rec)) {
    throw new LedgerError("ALREADY_FINISHED", `original ${id} is already finished`);
  }
  if (isUncertain(rec)) {
    throw new LedgerError(
      "CHECK_REQUIRED",
      `original ${id} is uncertain and must be checked before replay`,
    );
  }
}
