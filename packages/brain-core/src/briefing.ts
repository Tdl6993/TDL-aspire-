import type { BrainPage, Briefing, ChangeEvent, MemoryFact } from "./types.js";

function findPage(pages: BrainPage[], idOrTitle: RegExp): BrainPage | undefined {
  return pages.find(
    (p) => idOrTitle.test(p.id) || idOrTitle.test(p.title) || idOrTitle.test(p.path),
  );
}

function extractAsOf(sourcesPage: BrainPage | undefined): string | undefined {
  if (!sourcesPage) return undefined;
  const body = sourcesPage.body;
  const patterns = [
    /as[_\s-]?of\s*[:=]\s*(.+)$/im,
    /fresh(?:ness)?\s*[:=]\s*(.+)$/im,
    /last\s+updated\s*[:=]?\s*(.+)$/im,
    /\*\*as of\*\*\s*[:=]?\s*(.+)$/im,
  ];
  for (const re of patterns) {
    const m = body.match(re);
    if (m?.[1]) return m[1].trim().replace(/^[*_`]+|[*_`]+$/g, "");
  }
  return sourcesPage.updatedAt;
}

function extractOpenCommitments(pages: BrainPage[]): string[] {
  const decisions = pages.filter(
    (p) =>
      /decision/i.test(p.id) ||
      /decision/i.test(p.title) ||
      p.kind === "decision" ||
      /rules/i.test(p.id),
  );
  const commitments: string[] = [];
  const commitmentLine =
    /^\s*[-*]\s+(?:\[[ xX]\]\s+)?(?:commitment|open|todo|action)\s*[:=-]?\s*(.+)$/i;
  const openLine = /^\s*[-*]\s+\[ \]\s+(.+)$/;
  const labeled = /^\s*[-*]\s+\*\*(?:open|commitment|todo)\*\*\s*[:=-]?\s*(.+)$/i;

  for (const page of decisions) {
    for (const line of page.body.split(/\r?\n/)) {
      const m =
        line.match(commitmentLine) || line.match(labeled) || line.match(openLine);
      if (m?.[1]) {
        const text = m[1].trim();
        if (text && !commitments.includes(text)) commitments.push(text);
      }
    }
    // Also pick lines under an "Open commitments" heading
    const lines = page.body.split(/\r?\n/);
    let inOpen = false;
    for (const line of lines) {
      if (/^#{1,3}\s+.*open\s+commitments?/i.test(line)) {
        inOpen = true;
        continue;
      }
      if (inOpen && /^#{1,3}\s+/.test(line)) {
        inOpen = false;
        continue;
      }
      if (inOpen) {
        const bullet = line.match(/^\s*[-*]\s+(.+)$/);
        if (bullet?.[1]) {
          const text = bullet[1].trim();
          if (text && !commitments.includes(text)) commitments.push(text);
        }
      }
    }
  }
  return commitments.slice(0, 12);
}

function extractImportantTopics(pages: BrainPage[]): string[] {
  const topics: string[] = [];
  const start = findPage(pages, /start-here/i);
  const sops = findPage(pages, /sops?/i);
  const sources = [
    start,
    sops,
    ...pages.filter((p) => /topic|priority|focus/i.test(p.id)),
  ].filter(Boolean) as BrainPage[];

  for (const page of sources) {
    for (const line of page.body.split(/\r?\n/)) {
      const m = line.match(/^\s*[-*]\s+\*\*(.+?)\*\*/);
      if (m?.[1] && topics.length < 8) {
        const t = m[1].trim();
        if (!topics.includes(t)) topics.push(t);
      }
    }
    for (const h of page.headings ?? []) {
      if (/^(start here|sources|sops?|decisions)/i.test(h)) continue;
      if (topics.length < 8 && !topics.includes(h)) topics.push(h);
    }
  }
  return topics.slice(0, 8);
}

function buildHolds(memories: MemoryFact[], changes: ChangeEvent[]): string[] {
  const holds: string[] = [];
  for (const m of memories.slice(0, 5)) {
    holds.push(`Memory: ${m.title} — ${m.body.slice(0, 120)}`);
  }
  const recent = changes.filter((c) => c.type !== "removed").slice(0, 5);
  for (const c of recent) {
    holds.push(`Change (${c.type}): ${c.title ?? c.path}`);
  }
  return holds;
}

function buildSay(
  pages: BrainPage[],
  commitments: string[],
  topics: string[],
  asOf?: string,
): string[] {
  const say: string[] = [];
  say.push(
    asOf
      ? `TDL Brain briefing ready. Corpus as of ${asOf}.`
      : "TDL Brain briefing ready.",
  );
  say.push(`Loaded ${pages.length} page${pages.length === 1 ? "" : "s"} from the workspace.`);
  if (commitments.length > 0) {
    say.push(`${commitments.length} open commitment${commitments.length === 1 ? "" : "s"} on the board.`);
  } else {
    say.push("No open commitments detected on decisions pages.");
  }
  if (topics.length > 0) {
    say.push(`Focus areas: ${topics.slice(0, 3).join("; ")}.`);
  }
  return say;
}

function defaultSearchTips(): string[] {
  return [
    "Search by property address or nickname.",
    "Use kind filters: decision, document, person, property.",
    "Ask for SOPs by name from the SOPs index.",
    "Cite page ids when answering so humans can verify.",
  ];
}

/**
 * Build an Apex-style briefing from pages, memories, and recent changes.
 */
export function buildBriefing(
  pages: BrainPage[],
  memories: MemoryFact[] = [],
  changes: ChangeEvent[] = [],
): Briefing {
  const sourcesPage = findPage(pages, /^sources$/i) ?? findPage(pages, /sources/i);
  const as_of = extractAsOf(sourcesPage);
  const open_commitments = extractOpenCommitments(pages);
  const important_topics = extractImportantTopics(pages);
  const holds = buildHolds(memories, changes);
  const say = buildSay(pages, open_commitments, important_topics, as_of);
  const sources_used = pages.slice(0, 12).map((p) => p.id);

  return {
    say,
    holds,
    open_commitments,
    important_topics,
    search_tips: defaultSearchTips(),
    as_of,
    sources_used,
  };
}
