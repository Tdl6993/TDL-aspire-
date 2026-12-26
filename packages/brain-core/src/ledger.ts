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
  | "in_flight"
  | "retryable";

export type TerminalOutcome = "persisted" | "excluded" | "unresolved";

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
  terminal: TerminalOutcome | null;
  admitted: boolean;
  /** Claim number for this shared ledger. Pre-existing records have no counter. */
  attempt?: number;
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

export interface UncertainObservation {
  /** Required after a retry to reject stale evidence from a previous claim. */
  attempt?: number;
  verifiedReadback?: boolean;
  disposition?: "persisted" | "excluded" | "absent";
  persisted?: boolean;
  searchable?: boolean;
  note?: string;
}

export class LedgerError extends Error {
  constructor(
    readonly code:
      | "BATCH_TOO_LARGE"
      | "DAILY_LIMIT"
      | "ALREADY_FINISHED"
      | "CHECK_REQUIRED"
      | "DUPLICATE_ADMISSION"
      | "TERMINAL_CONFLICT"
      | "EVIDENCE_REQUIRED"
      | "CONTRADICTORY_OBSERVATION"
      | "ALREADY_IN_FLIGHT",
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
    persisted: n(counted.persisted, rows.filter((r) => r.terminal === "persisted").length),
    excluded: n(counted.excluded, rows.filter((r) => r.terminal === "excluded").length),
    unresolved: n(
      counted.unresolved,
      rows.filter((r) => r.terminal === "unresolved" || r.status === "in_flight" || r.unresolved).length,
    ),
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
    terminal: null,
    admitted: false,
    firstSeenDay: newYorkDay(now),
    updatedAt: now,
  };
  state.originals[id] = rec;
  return rec;
}

export function isFinished(record: OriginalRecord): boolean {
  return (
    TERMINAL.includes(record.status) ||
    record.terminal === "persisted" ||
    record.terminal === "excluded"
  );
}

export function isUncertain(record: OriginalRecord): boolean {
  return UNCERTAIN.includes(record.status) || record.unresolved || record.terminal === "unresolved";
}

function cloneState(state: LedgerState): LedgerState {
  return {
    originals: Object.fromEntries(
      Object.entries(state.originals).map(([id, rec]) => [id, { ...rec }]),
    ),
    dailyAccepted: Object.fromEntries(
      Object.entries(state.dailyAccepted).map(([day, ids]) => [day, [...ids]]),
    ),
    counted: { ...state.counted },
  };
}

function commitState(target: LedgerState, next: LedgerState): void {
  target.originals = next.originals;
  target.dailyAccepted = next.dailyAccepted;
  target.counted = next.counted;
}

/**
 * Accept a batch of unique original ids. The whole batch is validated before
 * any row or admission count is mutated. Duplicate admission before
 * disposition is deduped.
 */
export function acceptBatch(
  state: LedgerState,
  originalIds: string[],
  now: string,
): {
  accepted: string[];
  skippedFinished: string[];
  skippedDuplicate: string[];
  needsCheck: string[];
} {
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
  const skippedDuplicate: string[] = [];
  const needsCheck: string[] = [];
  const toAdmit: string[] = [];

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
    if (existing?.admitted) {
      skippedDuplicate.push(id);
      continue;
    }
    if (!acceptedToday.has(id)) {
      acceptedToday.add(id);
    }
    toAdmit.push(id);
    accepted.push(id);
  }

  if (acceptedToday.size > MAX_DAILY_ORIGINALS) {
    throw new LedgerError(
      "DAILY_LIMIT",
      `daily unique original limit ${MAX_DAILY_ORIGINALS} reached for ${day}`,
    );
  }

  const next = cloneState(state);
  for (const id of toAdmit) {
    const rec = touch(next, id, now);
    rec.admitted = true;
    rec.status = rec.status === "unknown" ? "discovered" : rec.status;
    rec.updatedAt = now;
  }
  next.dailyAccepted[day] = [...acceptedToday];
  next.counted.totalOriginals = true;
  commitState(state, next);
  return { accepted, skippedFinished, skippedDuplicate, needsCheck };
}

function hasAffirmativeEvidence(observation: UncertainObservation | null | undefined): boolean {
  if (!observation) return false;
  if (observation.verifiedReadback !== true) return false;
  if (observation.disposition === "persisted" || observation.disposition === "excluded" || observation.disposition === "absent") {
    return true;
  }
  // A negative flag alone cannot distinguish exclusion from absence.
  return observation.persisted === true;
}

function contradictoryObservation(observation: UncertainObservation): string | null {
  if (observation.disposition === "absent" && observation.persisted === true) {
    return "absent disposition contradicts persisted:true";
  }
  if (observation.disposition === "excluded" && observation.persisted === true) {
    return "excluded disposition contradicts persisted:true";
  }
  if (observation.disposition === "persisted" && observation.persisted === false) {
    return "persisted disposition contradicts persisted:false";
  }
  return null;
}

function assertMutableUnfinished(rec: OriginalRecord, action: string): void {
  if (isFinished(rec)) {
    throw new LedgerError(
      "ALREADY_FINISHED",
      `original ${rec.id} is already finished; ${action} refused`,
    );
  }
}

function setTerminal(rec: OriginalRecord, outcome: TerminalOutcome): void {
  if (rec.terminal && rec.terminal !== outcome) {
    throw new LedgerError(
      "TERMINAL_CONFLICT",
      `original ${rec.id} already has terminal outcome ${rec.terminal}`,
    );
  }
  rec.terminal = outcome;
  rec.persisted = outcome === "persisted";
  rec.excluded = outcome === "excluded";
  rec.unresolved = outcome === "unresolved";
  rec.status = outcome;
}

/** Inspect an uncertain item before any replay. Empty observations keep it held. */
export function checkUncertain(
  state: LedgerState,
  id: string,
  observation: UncertainObservation,
  now: string,
): OriginalRecord {
  const rec = state.originals[id];
  if (!rec) {
    throw new LedgerError("CHECK_REQUIRED", `unknown original ${id} must be discovered first`);
  }
  assertMutableUnfinished(rec, "checkUncertain");
  const contradiction = contradictoryObservation(observation ?? {});
  if (contradiction) {
    throw new LedgerError("CONTRADICTORY_OBSERVATION", contradiction);
  }

  if (!isUncertain(rec)) {
    throw new LedgerError("CHECK_REQUIRED", "record is not awaiting reconciliation");
  }
  const attempt = rec.attempt ?? 0;
  if ((attempt > 1 || observation?.attempt !== undefined) && observation?.attempt !== attempt) {
    throw new LedgerError("EVIDENCE_REQUIRED", "readback must match the current attempt");
  }
  if (observation?.searchable === true &&
      (observation.persisted === false || observation.disposition === "excluded" ||
       observation.disposition === "absent")) {
    throw new LedgerError("CONTRADICTORY_OBSERVATION", "searchable contradicts absence");
  }
  if (!hasAffirmativeEvidence(observation)) {
    rec.checkNote = observation?.note ?? "empty observation; remains uncertain";
    rec.unresolved = true;
    rec.status = rec.status === "in_flight" ? "in_flight" : "unresolved";
    rec.updatedAt = now;
    return rec;
  }

  // Only a verified result may release a previously recorded unresolved outcome.
  if (rec.terminal === "unresolved") rec.terminal = null;
  rec.checkNote = observation.note ?? "verified readback";
  rec.updatedAt = now;
  if (observation.disposition === "persisted" || observation.persisted === true) {
    setTerminal(rec, "persisted");
    rec.searchable = observation.searchable ?? rec.searchable;
    state.counted.persisted = true;
    if (rec.searchable) state.counted.searchable = true;
    return rec;
  }
  if (observation.disposition === "excluded") {
    setTerminal(rec, "excluded");
    state.counted.excluded = true;
    return rec;
  }
  rec.unresolved = false;
  rec.terminal = null;
  rec.attempt = Math.max(1, attempt);
  rec.searchable = false;
  rec.status = "retryable";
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
  setTerminal(rec, "persisted");
  rec.searchable = true;
  rec.updatedAt = now;
  state.counted.persisted = true;
  state.counted.searchable = true;
}

export function markExcluded(state: LedgerState, id: string, now: string): void {
  const rec = touch(state, id, now);
  setTerminal(rec, "excluded");
  rec.updatedAt = now;
  state.counted.excluded = true;
}

export function markUnresolved(state: LedgerState, id: string, now: string): void {
  const rec = touch(state, id, now);
  setTerminal(rec, "unresolved");
  rec.updatedAt = now;
  state.counted.unresolved = true;
}

export function markInFlight(state: LedgerState, id: string, now: string): void {
  const rec = state.originals[id];
  if (!rec) {
    throw new LedgerError("CHECK_REQUIRED", `unknown original ${id} must be discovered first`);
  }
  assertMutableUnfinished(rec, "markInFlight");
  if (rec.status === "in_flight") {
    throw new LedgerError(
      "ALREADY_IN_FLIGHT",
      `original ${id} is already in flight; second resume refused`,
    );
  }
  assertReplayAllowed(state, id);
  if (!rec.admitted) {
    throw new LedgerError("CHECK_REQUIRED", "admit the original before starting");
  }
  // This is the synchronous claim on a shared LedgerState. A persistent adapter
  // must commit the quota reservation and the claim in a single transaction.
  const day = newYorkDay(now);
  const accepted = state.dailyAccepted[day] ?? [];
  if (!accepted.includes(id)) {
    if (accepted.length >= MAX_DAILY_ORIGINALS) {
      throw new LedgerError("DAILY_LIMIT", "daily unique original limit reached");
    }
    state.dailyAccepted[day] = [...accepted, id];
  }
  rec.attempt = (rec.attempt ?? 0) + 1;
  rec.status = "in_flight";
  rec.unresolved = true;
  rec.terminal = rec.terminal === "persisted" || rec.terminal === "excluded" ? rec.terminal : null;
  rec.updatedAt = now;
  state.counted.unresolved = true;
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
