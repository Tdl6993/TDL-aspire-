import { describe, expect, it } from "vitest";
import { detectChanges, detectOrphans } from "./changes.js";
import type { PageSnapshot } from "./types.js";

describe("detectChanges", () => {
  const prev: PageSnapshot[] = [
    { path: "start-here.md", pageId: "start-here", title: "Start Here", hash: "aaa" },
    { path: "sources.md", pageId: "sources", title: "Sources", hash: "bbb" },
    { path: "old.md", pageId: "old", title: "Old", hash: "ccc" },
  ];

  const next: PageSnapshot[] = [
    { path: "start-here.md", pageId: "start-here", title: "Start Here", hash: "aaa" },
    { path: "sources.md", pageId: "sources", title: "Sources", hash: "bbb2" },
    { path: "new.md", pageId: "new", title: "New", hash: "ddd" },
  ];

  it("reports added, changed, and removed", () => {
    const events = detectChanges(prev, next);
    expect(events.find((e) => e.type === "added" && e.path === "new.md")).toBeTruthy();
    expect(
      events.find((e) => e.type === "changed" && e.path === "sources.md"),
    ).toBeTruthy();
    expect(events.find((e) => e.type === "removed" && e.path === "old.md")).toBeTruthy();
    expect(events.find((e) => e.path === "start-here.md")).toBeUndefined();
  });
});

describe("detectOrphans", () => {
  it("finds folder paths missing from the manifest", () => {
    const { orphans, missingFromFolder } = detectOrphans(
      ["start-here.md", "sources.md"],
      ["start-here.md", "sources.md", "orphan-notes.md"],
    );
    expect(orphans).toEqual(["orphan-notes.md"]);
    expect(missingFromFolder).toEqual([]);
  });

  it("finds manifest paths missing from the folder", () => {
    const { orphans, missingFromFolder } = detectOrphans(
      ["start-here.md", "ghost.md"],
      ["start-here.md"],
    );
    expect(orphans).toEqual([]);
    expect(missingFromFolder).toEqual(["ghost.md"]);
  });
});
