/** Memory helpers consolidated onto @tdl/brain-core. */
import {
  correct as coreCorrect,
  forget as coreForget,
  loadMemories,
  remember as coreRemember,
} from "@tdl/brain-core";
import { redactCredentials } from "./privacy.js";

export async function listMemory(memoryDir) {
  const facts = await loadMemories(memoryDir);
  return facts.map((f) => ({
    id: f.id,
    kind: f.forgotten ? "forgotten" : "memory",
    text: f.body,
    title: f.title,
    tags: f.tags || [],
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
    meta: { source: f.source },
  }));
}

export async function remember(memoryDir, entry) {
  const text = redactCredentials(entry.text || entry.body || "");
  const title = entry.title || text.slice(0, 80) || "note";
  const fact = await coreRemember(memoryDir, {
    title,
    body: text,
    tags: entry.tags,
    source: entry.meta?.source,
  });
  return {
    id: fact.id,
    kind: entry.kind || "memory",
    text: fact.body,
    title: fact.title,
    tags: fact.tags || [],
    createdAt: fact.createdAt,
    updatedAt: fact.updatedAt,
    meta: entry.meta || {},
  };
}

export async function correct(memoryDir, id, correction) {
  const entries = await listMemory(memoryDir);
  const existing = entries.find((e) => e.id === id);
  if (!existing) return null;
  const fact = await coreCorrect(memoryDir, {
    title: existing.title,
    body: redactCredentials(correction),
  });
  return {
    id: fact.id,
    kind: "correction",
    text: fact.body,
    title: fact.title,
    tags: fact.tags || [],
    createdAt: fact.createdAt,
    updatedAt: fact.updatedAt,
    meta: { previousText: existing.text },
  };
}

export async function forget(memoryDir, id) {
  const entries = await listMemory(memoryDir);
  const existing = entries.find((e) => e.id === id);
  if (!existing) return null;
  const ok = await coreForget(memoryDir, existing.title);
  if (!ok) return null;
  return { ...existing, kind: "forgotten" };
}

export async function searchMemory(memoryDir, query = "") {
  const entries = await listMemory(memoryDir);
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  return entries.filter(
    (e) =>
      e.text.toLowerCase().includes(q) ||
      (e.tags || []).some((t) => t.toLowerCase().includes(q)),
  );
}

export async function ensureMemoryDir() {
  // core remember() creates the directory
}
