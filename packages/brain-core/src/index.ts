export type {
  EntityKind,
  BrainPage,
  SearchHit,
  Briefing,
  MemoryFact,
  ChangeEvent,
  PrivacyFinding,
  SearchOptions,
  PageSnapshot,
} from "./types.js";

export { scanText, sharedPageAllowed } from "./privacy.js";

export { loadPages, searchPages, estimateTokens } from "./search.js";

export { buildBriefing } from "./briefing.js";

export {
  loadMemories,
  saveMemories,
  remember,
  correct,
  forget,
} from "./memory.js";

export { detectChanges, detectOrphans } from "./changes.js";

export type { EntityRecord } from "./entities.js";
export { extractEntitiesFromMarkdown } from "./entities.js";

export type { Audience, CallerRole } from "./audience.js";
export {
  normalizeAudience,
  normalizeCaller,
  isRestrictedAudience,
  visibleToCaller,
  parseFrontMatter,
} from "./audience.js";

export type {
  BrainStorage,
  StoredObject,
  FailureHook,
} from "./storage/types.js";
export {
  AlreadyExistsError,
  NotFoundError,
  InjectedFailureError,
} from "./storage/types.js";
export { MemoryStorage } from "./storage/memory.js";
export { FolderStorage } from "./storage/folder.js";
export { sha256Hex, canonicalJson, manifestName } from "./storage/hash.js";

export type {
  IndexEntry,
  IndexBlob,
  ReleaseManifest,
  ValidatedRelease,
  AuthorityLevel,
  AccessDeletionState,
  ProofState,
} from "./releases/types.js";
export { ReleaseError } from "./releases/types.js";
export {
  loadLatestRelease,
  commitRelease,
  publishRelease,
  rollbackRelease,
  mergeEntries,
  validateManifest,
  publishAccessState,
  loadLatestAccessState,
} from "./releases/protocol.js";

export type {
  ReportDoc,
  KnowledgeRecord,
  RetrieveHit,
  RetrieveRequest,
  RetrieveResult,
  RetrieveCorpus,
  GapRecord,
} from "./retrieve.js";
export {
  retrieve,
  getRecord,
  notFoundMessage,
  reportToRecord,
  entryToRecord,
  DAILY_FRESHNESS_HOURS,
} from "./retrieve.js";

export type {
  LedgerState,
  LedgerCounts,
  OriginalRecord,
  OriginalStatus,
  Count,
} from "./ledger.js";
export {
  emptyLedger,
  ledgerCounts,
  acceptBatch,
  checkUncertain,
  markReadable,
  markOcrCompanionVerified,
  markEligible,
  markScreened,
  markSearchable,
  markPersisted,
  markExcluded,
  markUnresolved,
  markInFlight,
  assertReplayAllowed,
  newYorkDay,
  MAX_BATCH_SIZE,
  MAX_DAILY_ORIGINALS,
} from "./ledger.js";

export type {
  HarnessFixtures,
  HarnessCase,
  HarnessScore,
  LiveFact,
  LookupEvent,
} from "./harness.js";
export { scoreQuestion, runHarness, HARNESS_CASES } from "./harness.js";

export {
  loadHarnessFixtures,
  loadFixtureIndex,
  loadFixtureReports,
  loadFixtureLive,
  FIXTURE_ROOT,
} from "./fixtures.js";
