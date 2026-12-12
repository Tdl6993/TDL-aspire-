import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { redactCredentials } from "./privacy.js";

/**
 * @typedef {{
 *   id: string,
 *   kind: 'memory' | 'correction' | 'report' | 'forgotten',
 *   text: string,
 *   tags?: string[],
 *   createdAt: string,
 *   updatedAt?: string,
 *   meta?: Record<string, unknown>
 * }} MemoryEntry
 */

/**
 * @param {string} memoryDir
 */
export async function ensureMemoryDir(memoryDir) {
  await fs.mkdir(memoryDir, { recursive: true });
}

/**
 * @param {string} memoryDir
 * @returns {Promise<MemoryEntry[]>}
 */
export async function listMemory(memoryDir) {
  await ensureMemoryDir(memoryDir);
  const indexPath = path.join(memoryDir, "index.json");
  try {
    const raw = await fs.readFile(indexPath, "utf8");
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") return [];
    throw err;
  }
}

/**
 * @param {string} memoryDir
 * @param {MemoryEntry[]} entries
 */
async function writeIndex(memoryDir, entries) {
  await ensureMemoryDir(memoryDir);
  const indexPath = path.join(memoryDir, "index.json");
  await fs.writeFile(indexPath, JSON.stringify(entries, null, 2) + "\n", "utf8");
}

/**
 * @param {string} memoryDir
 * @param {Omit<MemoryEntry, 'id' | 'createdAt'> & { id?: string }} entry
 */
export async function remember(memoryDir, entry) {
  const entries = await listMemory(memoryDir);
  const now = new Date().toISOString();
  const id = entry.id || randomUUID();
  /** @type {MemoryEntry} */
  const next = {
    id,
    kind: entry.kind || "memory",
    text: redactCredentials(entry.text),
    tags: entry.tags || [],
    createdAt: now,
    updatedAt: now,
    meta: entry.meta || {},
  };
  entries.push(next);
  await writeIndex(memoryDir, entries);
  await fs.writeFile(
    path.join(memoryDir, `${id}.md`),
    `# ${next.kind}: ${id}\n\n${next.text}\n`,
    "utf8"
  );
  return next;
}

/**
 * @param {string} memoryDir
 * @param {string} id
 * @param {string} correction
 */
export async function correct(memoryDir, id, correction) {
  const entries = await listMemory(memoryDir);
  const idx = entries.findIndex((e) => e.id === id);
  if (idx < 0) return null;
  const now = new Date().toISOString();
  entries[idx] = {
    ...entries[idx],
    kind: "correction",
    text: redactCredentials(correction),
    updatedAt: now,
    meta: { ...(entries[idx].meta || {}), previousText: entries[idx].text },
  };
  await writeIndex(memoryDir, entries);
  return entries[idx];
}

/**
 * Soft-delete: mark forgotten, keep audit trail.
 * @param {string} memoryDir
 * @param {string} id
 */
export async function forget(memoryDir, id) {
  const entries = await listMemory(memoryDir);
  const idx = entries.findIndex((e) => e.id === id);
  if (idx < 0) return null;
  const now = new Date().toISOString();
  entries[idx] = {
    ...entries[idx],
    kind: "forgotten",
    updatedAt: now,
    meta: { ...(entries[idx].meta || {}), forgottenAt: now },
  };
  await writeIndex(memoryDir, entries);
  return entries[idx];
}

/**
 * Active (non-forgotten) memories matching optional query.
 * @param {string} memoryDir
 * @param {string} [query]
 */
export async function searchMemory(memoryDir, query = "") {
  const entries = await listMemory(memoryDir);
  const active = entries.filter((e) => e.kind !== "forgotten");
  const q = query.trim().toLowerCase();
  if (!q) return active;
  return active.filter(
    (e) =>
      e.text.toLowerCase().includes(q) ||
      (e.tags || []).some((t) => t.toLowerCase().includes(q))
  );
}
