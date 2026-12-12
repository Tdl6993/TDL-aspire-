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
