import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { forget, loadMemories, remember } from "./memory.js";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function tempMemoryDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "brain-memory-"));
  dirs.push(dir);
  return dir;
}

describe("memory remember/forget", () => {
  it("remembers a fact and loads it back", async () => {
    const dir = await tempMemoryDir();
    const saved = await remember(dir, {
      title: "Preferred mulch vendor",
      body: "Use Northside Supply for spring orders (synthetic).",
      tags: ["vendor"],
    });
    expect(saved.id).toBeTruthy();
    expect(saved.forgotten).toBe(false);

    const loaded = await loadMemories(dir);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.title).toBe("Preferred mulch vendor");
  });

  it("upserts by title on remember", async () => {
    const dir = await tempMemoryDir();
    await remember(dir, { title: "Crew default", body: "3 people" });
    await remember(dir, { title: "Crew default", body: "4 people on large installs" });
    const loaded = await loadMemories(dir);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.body).toContain("4 people");
  });

  it("forgets a fact so it no longer loads", async () => {
    const dir = await tempMemoryDir();
    await remember(dir, { title: "Temp note", body: "forget me" });
    const ok = await forget(dir, "Temp note");
    expect(ok).toBe(true);
    const loaded = await loadMemories(dir);
    expect(loaded).toHaveLength(0);
  });
});
