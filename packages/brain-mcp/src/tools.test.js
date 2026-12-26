import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { loadConfig } from "./config.js";
import { createToolHandlers } from "./tools/index.js";

describe("brain-mcp retrieval", () => {
  it("uses the shared retrieve path and withholds owner-only hits from team callers", async () => {
    const memoryDir = await mkdtemp(path.join(os.tmpdir(), "brain-mcp-"));
    try {
      const handlers = createToolHandlers({ ...loadConfig(), memoryDir, caller: "team" });
      const search = await handlers.brain_search({
        query: "mulch depth",
        caller: "team",
      });
      assert.equal(search.structuredContent.searchedBrainFirst, true);
      assert.ok(search.structuredContent.hits.length > 0);
      assert.ok(search.structuredContent.hits[0].source);
      assert.ok("dateChecked" in search.structuredContent.hits[0]);

      const restricted = await handlers.brain_search({
        query: "owner-only compensation worksheet",
        caller: "team",
      });
      const blob = JSON.stringify(restricted);
      assert.equal(
        restricted.structuredContent.hits.some((h) => /owner-worksheet|unknown-audience/.test(h.id)),
        false,
      );
      assert.equal(blob.includes("withheld-secret-token"), false);
      assert.equal(blob.includes("private cabinet"), false);

      const missing = await handlers.brain_get({ id: "idx-owner-worksheet", caller: "team" });
      assert.equal(missing.isError, true);
      assert.equal(missing.content[0].text, "No matching Brain record is available.");
    } finally {
      await rm(memoryDir, { recursive: true, force: true });
    }
  });
});
