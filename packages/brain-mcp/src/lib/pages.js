/** Page loading now goes through @tdl/brain-core. */
export { loadPages } from "@tdl/brain-core";

export function pathToId(rel) {
  return String(rel)
    .replace(/\\/g, "/")
    .replace(/\.md$/i, "")
    .replace(/\/+/g, "/")
    .replace(/^\//, "");
}

export function findPage(pages, idOrPath) {
  const key = String(idOrPath).replace(/\.md$/i, "").replace(/\\/g, "/");
  return (
    pages.find((p) => p.id === key) ||
    pages.find((p) => p.path === key || String(p.path).endsWith(`/${key}.md`)) ||
    null
  );
}
