import type { ChangeEvent, PageSnapshot } from "./types.js";

function keyOf(s: PageSnapshot): string {
  return s.path;
}

/**
 * Diff two snapshots of the corpus. Returns added / changed / removed events.
 */
export function detectChanges(
  prevSnapshot: PageSnapshot[],
  nextSnapshot: PageSnapshot[],
): ChangeEvent[] {
  const prev = new Map(prevSnapshot.map((s) => [keyOf(s), s]));
  const next = new Map(nextSnapshot.map((s) => [keyOf(s), s]));
  const events: ChangeEvent[] = [];

  for (const [path, n] of next) {
    const p = prev.get(path);
    if (!p) {
      events.push({
        type: "added",
        path,
        pageId: n.pageId,
        title: n.title,
        detail: "new page",
      });
      continue;
    }
    if (p.hash !== n.hash) {
      events.push({
        type: "changed",
        path,
        pageId: n.pageId ?? p.pageId,
        title: n.title ?? p.title,
        detail: "content hash changed",
      });
    }
  }

  for (const [path, p] of prev) {
    if (!next.has(path)) {
      events.push({
        type: "removed",
        path,
        pageId: p.pageId,
        title: p.title,
        detail: "missing from next snapshot",
      });
    }
  }

  return events.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Paths present in the folder listing but missing from the manifest (orphans),
 * and optionally paths in the manifest missing from folders (inverse orphans
 * reported with prefix "missing:").
 *
 * Returns orphan folder paths (in folderPaths but not manifestPaths).
 */
export function detectOrphans(
  manifestPaths: string[],
  folderPaths: string[],
): { orphans: string[]; missingFromFolder: string[] } {
  const normalize = (p: string) => p.replace(/\\/g, "/").replace(/^\.\//, "");
  const manifest = new Set(manifestPaths.map(normalize));
  const folder = new Set(folderPaths.map(normalize));

  const orphans = [...folder].filter((p) => !manifest.has(p)).sort();
  const missingFromFolder = [...manifest].filter((p) => !folder.has(p)).sort();
  return { orphans, missingFromFolder };
}
