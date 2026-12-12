# @tdl/brain-mcp

MCP server for **TDL Brain**: token-budgeted search, briefing, page get, and durable memory over markdown pages.

Primary transport is **stdio**. Optional local HTTP (`TDL_BRAIN_HTTP=1`) exposes `/health`, `/tools`, and `POST /tools/:name` for demos.

## Env

| Variable | Default | Purpose |
| --- | --- | --- |
| `TDL_BRAIN_PAGES_DIR` | `../../data/pages` (from package) | Markdown brain store |
| `TDL_BRAIN_MEMORY_DIR` | `../../data/memory` | Memory JSON + notes |
| `TDL_BRAIN_TOKEN_BUDGET` | `4000` | Default search token budget |
| `TDL_BRAIN_HTTP` | unset | Set `1` to enable HTTP |
| `TDL_BRAIN_HTTP_PORT` | `8787` | HTTP port |
| `TDL_BRAIN_HTTP_HOST` | `127.0.0.1` | Bind address |

Search/privacy helpers ship as a **minimal local copy** under `src/lib/` so this package compiles alone. When `@tdl/brain-core` lands in the workspace, swap imports to `workspace:*`.

## Tools (Apex-aligned)

- `brain_briefing` — shift briefing from pages + memory
- `brain_search` — token-budgeted keyword search
- `brain_get` — fetch one page by id/path
- `brain_whats_new` — recent page + memory updates
- `brain_remember` / `brain_correct` / `brain_forget` — memory CRUD
- `brain_report` — file an ops report into memory

## Install

From the monorepo root (or this package):

```bash
cd packages/brain-mcp
npm install
```

Run:

```bash
npx tdl-brain-mcp
# or
node bin/tdl-brain-mcp.js
```

## Cursor MCP config (stdio)

Add to Cursor MCP settings (`.cursor/mcp.json` or user MCP config):

```json
{
  "mcpServers": {
    "tdl-brain": {
      "command": "node",
      "args": ["/absolute/path/to/workspace/packages/brain-mcp/bin/tdl-brain-mcp.js"],
      "env": {
        "TDL_BRAIN_PAGES_DIR": "/absolute/path/to/workspace/data/pages",
        "TDL_BRAIN_MEMORY_DIR": "/absolute/path/to/workspace/data/memory",
        "TDL_BRAIN_TOKEN_BUDGET": "4000"
      }
    }
  }
}
```

Or via the package bin after `npm link` / workspace install:

```json
{
  "mcpServers": {
    "tdl-brain": {
      "command": "tdl-brain-mcp",
      "env": {
        "TDL_BRAIN_PAGES_DIR": "/absolute/path/to/workspace/data/pages",
        "TDL_BRAIN_MEMORY_DIR": "/absolute/path/to/workspace/data/memory"
      }
    }
  }
}
```

## Privacy

Shared pages are checked for net-profit and credential patterns on `brain_get`. Memory writes redact credential-looking lines. Do not put real customer PII or credentials in fixtures.
