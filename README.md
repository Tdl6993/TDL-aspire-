# TDL Brain

Company knowledge base for assistants: Markdown reports plus a private index. Search the Brain **first**. Use a live system only when retrieval says a narrow lookup is needed.

This repository is public. Fixtures here are fictional. Do not add real company, customer, or staff data.

## How another assistant uses it

1. Call `brain_search` (MCP) or `GET /api/search?q=...` (search app).
2. Read the ranked hits. Each hit includes `source`, `dateChecked`, `authority`, `audience`, and `liveLookupReason`.
3. If `liveLookup.needed` is true, do a **narrow** live lookup for that scope only. A knowledge gap is recorded.
4. If the Brain already has a current approved or historical answer, do not scan mail, calendars, or file stores.
5. Pass `caller=team` unless the owner is the caller. Unknown caller or audience is treated as restricted. Owner-only records are omitted from hits, counts, snippets, errors, and gap logs.

Default fixtures live in `packages/brain-core/fixtures/` (15 reports + a small index). The large private index is not stored in this repo.

## Packages

| Path | Role |
| --- | --- |
| `packages/brain-core` | Single implementation of storage, releases, retrieval, privacy, ledger, and the test harness |
| `packages/brain-mcp` | MCP tools over that retrieval path |
| `apps/search` | Local search UI over the same path |
| `packages/brain-refresh` | **Reference / test-only.** Not the live report generator |

## Index releases

Storage is create-only: create a new name, read, list. No overwrite.

- Each release writes a new immutable index object, reads it back, and checksums it.
- The commit is a create-only manifest with the next number.
- Readers take the highest manifest that fully validates. Corrupt manifests are skipped.
- If two writers race, the loser rebuilds only when the edits are disjoint and no explicit base version is pinned.
- Each manifest binds the index plus deterministic search and review artifacts from that same verified release.
- Rollback writes a new manifest that points at earlier files. Readers still recheck current access and deletion state.
- Daily source reports expire after 36 hours and then require a live lookup. Missing proof is treated as unknown.

The in-memory and local-folder stores can inject crashes, partial writes, and stale listings. A real OneDrive adapter is not included.

## Ingestion ledger

Batches hold at most 20 originals. A America/New_York calendar day accepts at most 1,000 unique originals. Finished work is not repeated. Uncertain items are checked before replay. OCR verification is not ingestion. Unmeasured counts stay `null`.

## Commands

```bash
npm install
npm run build
npm test
npm run search
```

MCP (stdio), after build:

```bash
node packages/brain-mcp/bin/tdl-brain-mcp.js
```

## Tests

`npm test` builds `@tdl/brain-core` and runs core, MCP, and search tests. Release safety is proven against the in-memory and local-folder stores, including concurrent writers, stale bases, crashes, corrupt uploads, corrupt manifests, stale listings, idempotent reruns, rollback, and carry-forward of validated entries.
