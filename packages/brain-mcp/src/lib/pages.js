import fs from "node:fs/promises";
import path from "node:path";

/**
 * @typedef {import('./search.js').BrainPage} BrainPage
 */

/**
 * Walk a directory for markdown files.
 * @param {string} dir
 * @returns {Promise<string[]>}
 */
async function walkMarkdown(dir) {
  /** @type {string[]} */
  const out = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") return out;
    throw err;
  }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...(await walkMarkdown(full)));
    } else if (ent.isFile() && /\.md$/i.test(ent.name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Derive a stable page id from relative path.
 * @param {string} rel
 */
export function pathToId(rel) {
  return rel
    .replace(/\\/g, "/")
    .replace(/\.md$/i, "")
    .replace(/\/+/g, "/")
    .replace(/^\//, "");
}

/**
 * @param {string} body
 * @param {string} fallback
 */
function extractTitle(body, fallback) {
  const m = body.match(/^#\s+(.+)$/m);
  return m ? m[1].trim() : fallback;
}

/**
 * Load all markdown pages under pagesDir.
 * @param {string} pagesDir
 * @returns {Promise<BrainPage[]>}
 */
export async function loadPages(pagesDir) {
  const root = path.resolve(pagesDir);
  const files = await walkMarkdown(root);
  /** @type {BrainPage[]} */
  const pages = [];

  for (const file of files) {
    const rel = path.relative(root, file);
    const body = await fs.readFile(file, "utf8");
    const stat = await fs.stat(file);
    const id = pathToId(rel);
    pages.push({
      id,
      title: extractTitle(body, id),
      path: rel.replace(/\\/g, "/"),
      body,
      mtime: stat.mtime.toISOString(),
    });
  }

  return pages.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * @param {BrainPage[]} pages
 * @param {string} idOrPath
 */
export function findPage(pages, idOrPath) {
  const key = String(idOrPath).replace(/\.md$/i, "").replace(/\\/g, "/");
  return (
    pages.find((p) => p.id === key) ||
    pages.find((p) => p.path === key || p.path === `${key}.md`) ||
    null
  );
}
