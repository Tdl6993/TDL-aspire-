import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadHarnessFixtures, retrieve } from "@tdl/brain-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const uiPath = path.join(here, "ui.html");

let corpusPromise;

async function corpus() {
  if (!corpusPromise) corpusPromise = loadHarnessFixtures();
  return corpusPromise;
}

export async function handleSearchRequest(request) {
  const url = new URL(request.url, "http://127.0.0.1");

  if (url.pathname === "/api/search") {
    const q = url.searchParams.get("q") || "";
    const caller = url.searchParams.get("caller") || request.headers.get("x-brain-caller") || "team";
    const data = await corpus();
    const result = retrieve(
      { entries: data.entries, reports: data.reports },
      { query: q, caller, now: url.searchParams.get("now") || undefined },
    );
    return Response.json(
      {
        query: q,
        source: "brain-core",
        ...result,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  if (url.pathname === "/" || url.pathname === "/index.html") {
    const html = await readFile(uiPath, "utf8");
    return new Response(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
      },
    });
  }

  if (url.pathname === "/health") {
    return Response.json({ ok: true, app: "TDL Brain" });
  }

  return new Response("Not found", { status: 404 });
}
