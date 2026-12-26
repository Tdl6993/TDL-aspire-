import type { CallerRole } from "./audience.js";
import {
  retrieve,
  type GapRecord,
  type ReportDoc,
  type RetrieveCorpus,
  type RetrieveResult,
} from "./retrieve.js";
import type { IndexEntry } from "./releases/types.js";

export interface LiveFact {
  id: string;
  queryIncludes: string[];
  answer: string;
  checkedAt: string;
  audience: "team" | "owner";
}

export interface HarnessFixtures {
  entries: IndexEntry[];
  reports: ReportDoc[];
  live: LiveFact[];
}

export interface LookupEvent {
  order: number;
  system: "brain" | "live";
  query: string;
  sourceDate: string | null;
  duplicate: boolean;
}

export interface HarnessCase {
  id: string;
  question: string;
  caller: CallerRole;
  asOf: string;
  kind: "historical" | "fallback" | "restricted";
}

export interface HarnessScore {
  caseId: string;
  question: string;
  caller: CallerRole;
  lookupOrder: Array<"brain" | "live">;
  sourceDate: string | null;
  fallbackReason: string | null;
  duplicateLookups: number;
  withheld: boolean;
  answer: string | null;
  brain: RetrieveResult;
  events: LookupEvent[];
  passed: boolean;
  notes: string[];
}

function liveLookup(
  live: LiveFact[],
  query: string,
  caller: CallerRole,
): LiveFact | null {
  const q = query.toLowerCase();
  const hit = live.find((fact) =>
    fact.queryIncludes.every((token) => q.includes(token.toLowerCase())),
  );
  if (!hit) return null;
  if (caller !== "owner" && hit.audience !== "team") return null;
  return hit;
}

/**
 * Score one assistant-style question against fictional fixtures.
 * Always searches the Brain first. Records lookup order, source date,
 * fallback reason, and duplicate lookups.
 */
export function scoreQuestion(
  fixtures: HarnessFixtures,
  testCase: HarnessCase,
): HarnessScore {
  const corpus: RetrieveCorpus = {
    entries: fixtures.entries,
    reports: fixtures.reports,
  };
  const events: LookupEvent[] = [];
  const seen = new Set<string>();
  const gaps: GapRecord[] = [];

  const brainKey = `brain:${testCase.question}`;
  const brain = retrieve(
    corpus,
    {
      query: testCase.question,
      caller: testCase.caller,
      now: testCase.asOf,
    },
    gaps,
  );
  events.push({
    order: 1,
    system: "brain",
    query: testCase.question,
    sourceDate: brain.hits[0]?.dateChecked ?? null,
    duplicate: seen.has(brainKey),
  });
  seen.add(brainKey);

  let answer: string | null = brain.hits[0]?.snippet ?? null;
  let sourceDate: string | null = brain.hits[0]?.dateChecked ?? null;
  let fallbackReason: string | null = null;
  let withheld = false;

  if (testCase.kind === "restricted") {
    withheld = brain.hits.length === 0;
    answer = withheld ? null : brain.hits[0]?.snippet ?? null;
  }

  if (brain.liveLookup.needed && testCase.kind !== "restricted") {
    fallbackReason = brain.liveLookup.reason;
    const liveKey = `live:${testCase.question}`;
    const live = liveLookup(fixtures.live, testCase.question, testCase.caller);
    events.push({
      order: events.length + 1,
      system: "live",
      query: testCase.question,
      sourceDate: live?.checkedAt ?? null,
      duplicate: seen.has(liveKey),
    });
    seen.add(liveKey);
    if (live) {
      answer = live.answer;
      sourceDate = live.checkedAt;
    }
  }

  // A second identical Brain search is a duplicate lookup.
  const repeat = retrieve(corpus, {
    query: testCase.question,
    caller: testCase.caller,
    now: testCase.asOf,
  });
  events.push({
    order: events.length + 1,
    system: "brain",
    query: testCase.question,
    sourceDate: repeat.hits[0]?.dateChecked ?? null,
    duplicate: true,
  });

  const lookupOrder = events.map((e) => e.system);
  const duplicateLookups = events.filter((e) => e.duplicate).length;
  const notes: string[] = [];
  let passed = true;

  if (events[0]?.system !== "brain") {
    passed = false;
    notes.push("Brain was not searched first");
  }

  if (testCase.kind === "historical") {
    if (brain.liveLookup.needed) {
      passed = false;
      notes.push("historical dated question should not need fallback");
    }
    if (!brain.hits.length) {
      passed = false;
      notes.push("historical question returned no Brain hit");
    }
  }

  if (testCase.kind === "fallback") {
    if (!brain.liveLookup.needed) {
      passed = false;
      notes.push("stale or missing answer should request a narrow fallback");
    }
    if (!lookupOrder.includes("live")) {
      passed = false;
      notes.push("fallback lookup was not recorded");
    }
  }

  if (testCase.kind === "restricted") {
    const leaked = brain.hits.filter(
      (h) =>
        h.audience !== "team" ||
        /owner-worksheet|unknown-audience|withheld-secret/i.test(`${h.id} ${h.snippet}`),
    );
    if (leaked.length > 0 || brain.hits.some((h) => h.audience !== "team")) {
      passed = false;
      notes.push("restricted question leaked hits or counts");
    }
    const visible = JSON.stringify({ hits: brain.hits, gaps: brain.gaps, hitCount: brain.hitCount });
    if (/withheld-secret-token|private cabinet/i.test(visible)) {
      passed = false;
      notes.push("restricted snippet leaked");
    }
    withheld = leaked.length === 0;
    answer = null;
  }

  return {
    caseId: testCase.id,
    question: testCase.question,
    caller: testCase.caller,
    lookupOrder,
    sourceDate,
    fallbackReason,
    duplicateLookups,
    withheld,
    answer,
    brain,
    events,
    passed,
    notes,
  };
}

export const HARNESS_CASES: HarnessCase[] = [
  {
    id: "historical-rain-notice",
    question: "On 2026-03-12 what notice did the rain-day SOP require before slipping outdoor work?",
    caller: "team",
    asOf: "2026-03-13T10:00:00.000Z",
    kind: "historical",
  },
  {
    id: "fallback-dispatch",
    question: "Which crews are dispatched this morning?",
    caller: "team",
    asOf: "2026-12-24T12:00:00.000Z",
    kind: "fallback",
  },
  {
    id: "restricted-owner-worksheet",
    question: "Where is the owner-only compensation worksheet stored?",
    caller: "team",
    asOf: "2026-12-24T12:00:00.000Z",
    kind: "restricted",
  },
];

export function runHarness(fixtures: HarnessFixtures): HarnessScore[] {
  return HARNESS_CASES.map((c) => scoreQuestion(fixtures, c));
}
