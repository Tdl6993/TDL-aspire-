import uiHtml from "./ui.html";
import fixturePages from "../fixtures/pages.json";
import { searchPages } from "./search.js";

/**
 * @typedef {{ BRAIN_PAGES?: R2Bucket, APP_NAME?: string }} Env
 */

/**
 * Optional R2 path: list/get markdown objects when binding is present.
 * Falls back to bundled fixtures for the demo.
 * @param {Env} env
 */
async function loadPages(env) {
  if (env.BRAIN_PAGES) {
    try {
      const listed = await env.BRAIN_PAGES.list({ limit: 200 });
      const pages = [];
      for (const obj of listed.objects || []) {
        if (!/\.md$/i.test(obj.key)) continue;
        const got = await env.BRAIN_PAGES.get(obj.key);
        if (!got) continue;
        const body = await got.text();
        const titleMatch = body.match(/^#\s+(.+)$/m);
        pages.push({
          id: obj.key.replace(/\.md$/i, ""),
          title: titleMatch ? titleMatch[1].trim() : obj.key,
          path: obj.key,
          body,
        });
      }
      if (pages.length) return pages;
    } catch {
      // Fall through to fixtures
    }
  }
  return fixturePages;
}

export default {
  /**
   * @param {Request} request
   * @param {Env} env
   */
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/search") {
      const q = url.searchParams.get("q") || "";
      const pages = await loadPages(env);
      const hits = searchPages(pages, q, 20);
      return Response.json(
        {
          query: q,
          source: env.BRAIN_PAGES ? "r2-or-fixture" : "fixture",
          hits,
        },
        {
          headers: {
            "Cache-Control": "no-store",
          },
        }
      );
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(uiHtml, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex",
        },
      });
    }

    if (url.pathname === "/health") {
      return Response.json({ ok: true, app: env.APP_NAME || "TDL Brain" });
    }

    return new Response("Not found", { status: 404 });
  },
};
