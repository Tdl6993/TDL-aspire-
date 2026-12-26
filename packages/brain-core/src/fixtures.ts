import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontMatter } from "./audience.js";
import type { HarnessFixtures, LiveFact } from "./harness.js";
import type { ReportDoc } from "./retrieve.js";
import type { IndexEntry } from "./releases/types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURE_ROOT = path.resolve(here, "../fixtures");

export async function loadFixtureIndex(
  file = path.join(FIXTURE_ROOT, "index.json"),
): Promise<IndexEntry[]> {
  const raw = JSON.parse(await readFile(file, "utf8")) as { entries: IndexEntry[] };
  return raw.entries;
}

export async function loadFixtureReports(
  dir = path.join(FIXTURE_ROOT, "reports"),
): Promise<ReportDoc[]> {
  const names = (await readdir(dir)).filter((n) => n.endsWith(".md")).sort();
  const reports: ReportDoc[] = [];
  for (const name of names) {
    const body = await readFile(path.join(dir, name), "utf8");
    const parsed = parseFrontMatter(body);
    const id = name.replace(/\.md$/i, "");
    reports.push({
      id,
      title: parsed.content.match(/^#\s+(.+)$/m)?.[1]?.trim() || id,
      path: name,
      body,
      source: parsed.attrs.source || `report:${id}`,
      checkedAt: parsed.attrs.checkedAt ?? null,
      authority: (parsed.attrs.authority as ReportDoc["authority"]) || "unknown",
      audience: (parsed.attrs.audience as ReportDoc["audience"]) || "unknown",
      kind: parsed.attrs.kind,
      operational: parsed.attrs.operational === "true" || parsed.attrs.kind === "operational",
      proof: parsed.attrs.proof === "verified" ? "verified" : "unknown",
      daily: true,
    });
  }
  return reports;
}

export async function loadFixtureLive(
  file = path.join(FIXTURE_ROOT, "live.json"),
): Promise<LiveFact[]> {
  return JSON.parse(await readFile(file, "utf8")) as LiveFact[];
}

export async function loadHarnessFixtures(): Promise<HarnessFixtures> {
  const [entries, reports, live] = await Promise.all([
    loadFixtureIndex(),
    loadFixtureReports(),
    loadFixtureLive(),
  ]);
  return { entries, reports, live };
}
