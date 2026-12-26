/**
 * Search app adapter. Ranking, audience, and live-lookup rules live in
 * @tdl/brain-core so MCP and this app share one retrieval path.
 */
import { retrieve } from "@tdl/brain-core";

export function searchPages(corpus, query, opts = {}) {
  return retrieve(corpus, {
    query,
    caller: opts.caller || "team",
    limit: opts.limit ?? 8,
    now: opts.now,
  });
}
