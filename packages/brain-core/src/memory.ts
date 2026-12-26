import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { MemoryFact } from "./types.js";

const DEFAULT_FILE = "facts.jsonl";

function memoryFile(memoryDir: string): string {
  return path.join(memoryDir, DEFAULT_FILE);
}

function parseLine(line: string): MemoryFact | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const obj = JSON.parse(trimmed) as MemoryFact;
    if (!obj || typeof obj.title !== "string") return null;
    return obj;
  } catch {
    return null;
  }
}

/**
 * Load active (non-forgotten) memory facts from a JSONL file under memoryDir.
 */
export async function loadMemories(memoryDir: string): Promise<MemoryFact[]> {
  const file = memoryFile(memoryDir);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") return [];
    throw err;
  }

  const byTitle = new Map<string, MemoryFact>();
  for (const line of raw.split(/\r?\n/)) {
    const fact = parseLine(line);
    if (!fact) continue;
    const key = fact.title.toLowerCase();
    byTitle.set(key, fact);
  }

  return [...byTitle.values()]
    .filter((f) => !f.forgotten)
    .sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * Persist the full fact set as JSONL (one object per line).
 */
export async function saveMemories(
  memoryDir: string,
  facts: MemoryFact[],
): Promise<void> {
  await mkdir(memoryDir, { recursive: true });
  const file = memoryFile(memoryDir);
  const body = facts.map((f) => JSON.stringify(f)).join("\n") + (facts.length ? "\n" : "");
  await writeFile(file, body, "utf8");
}

async function loadAllIncludingForgotten(memoryDir: string): Promise<MemoryFact[]> {
  const file = memoryFile(memoryDir);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") return [];
    throw err;
  }
  const byTitle = new Map<string, MemoryFact>();
  for (const line of raw.split(/\r?\n/)) {
    const fact = parseLine(line);
    if (!fact) continue;
    byTitle.set(fact.title.toLowerCase(), fact);
  }
  return [...byTitle.values()];
}

/**
 * Remember (upsert) a fact by title.
 */
export async function remember(
  memoryDir: string,
  input: { title: string; body: string; tags?: string[]; source?: string },
): Promise<MemoryFact> {
  const now = new Date().toISOString();
  const all = await loadAllIncludingForgotten(memoryDir);
  const key = input.title.toLowerCase();
  const existing = all.find((f) => f.title.toLowerCase() === key);
  let fact: MemoryFact;
  if (existing) {
    fact = {
      ...existing,
      title: input.title,
      body: input.body,
      tags: input.tags ?? existing.tags,
      source: input.source ?? existing.source,
      updatedAt: now,
      forgotten: false,
    };
    const idx = all.findIndex((f) => f.title.toLowerCase() === key);
    all[idx] = fact;
  } else {
    fact = {
      id: randomUUID(),
      title: input.title,
      body: input.body,
      createdAt: now,
      updatedAt: now,
      tags: input.tags,
      source: input.source,
      forgotten: false,
    };
    all.push(fact);
  }
  await saveMemories(memoryDir, all);
  return fact;
}

/**
 * Correct an existing fact by title (body/tags). Creates if missing.
 */
export async function correct(
  memoryDir: string,
  input: { title: string; body: string; tags?: string[]; source?: string },
): Promise<MemoryFact> {
  return remember(memoryDir, input);
}

/**
 * Soft-forget a fact by title. Returns true if a fact was marked forgotten.
 */
export async function forget(memoryDir: string, title: string): Promise<boolean> {
  const all = await loadAllIncludingForgotten(memoryDir);
  const key = title.toLowerCase();
  const idx = all.findIndex((f) => f.title.toLowerCase() === key);
  if (idx < 0) return false;
  const now = new Date().toISOString();
  all[idx] = { ...all[idx], forgotten: true, updatedAt: now };
  await saveMemories(memoryDir, all);
  return true;
}
