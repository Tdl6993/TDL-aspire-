import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { handleSearchRequest } from "./handler.js";

describe("search app", () => {
  it("uses the shared Brain retrieval path", async () => {
    const res = await handleSearchRequest(
      new Request("http://127.0.0.1/api/search?q=mulch%20depth&caller=team"),
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.searchedBrainFirst, true);
    assert.ok(data.hits.length > 0);
    assert.ok(data.hits[0].source);
    assert.ok(data.hits[0].authority);
  });

  it("withholds owner-only records from a team caller", async () => {
    const res = await handleSearchRequest(
      new Request("http://127.0.0.1/api/search?q=owner-only%20compensation%20worksheet&caller=team"),
    );
    const data = await res.json();
    const blob = JSON.stringify(data);
    assert.equal(data.hits.some((h) => /owner-worksheet|unknown-audience/.test(h.id)), false);
    assert.equal(blob.includes("withheld-secret-token"), false);
    assert.equal(blob.includes("private cabinet"), false);
  });
});
