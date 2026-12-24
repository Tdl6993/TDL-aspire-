import { loadFixtureIndex, loadFixtureReports, loadPages } from "@tdl/brain-core";

export async function loadCorpus(config) {
  const [entries, reports, pages] = await Promise.all([
    loadFixtureIndex(config.indexPath),
    loadFixtureReports(config.reportsDir),
    loadPages(config.pagesDir),
  ]);

  const pageReports = pages.map((p) => ({
    id: p.id,
    title: p.title,
    path: p.path,
    body: p.body,
    source: p.source || `page:${p.id}`,
    checkedAt: p.checkedAt ?? p.updatedAt ?? null,
    authority: p.authority || "unverified",
    audience: p.audience || "unknown",
    kind: p.kind,
    operational: p.operational,
  }));

  return {
    entries,
    reports: [...reports, ...pageReports],
  };
}
