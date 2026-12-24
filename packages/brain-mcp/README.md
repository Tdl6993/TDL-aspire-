# @tdl/brain-mcp

MCP server for TDL Brain. Search, get, briefing, and memory all go through `@tdl/brain-core`.

Assistants should call `brain_search` before any live system. Results include source, date checked, authority, audience, and whether a narrow live lookup is needed.

## Env

| Variable | Default | Purpose |
| --- | --- | --- |
| `TDL_BRAIN_PAGES_DIR` | `data/pages` | Extra markdown pages |
| `TDL_BRAIN_REPORTS_DIR` | core fixture reports | The 15 fixture reports |
| `TDL_BRAIN_INDEX_PATH` | core fixture index | Private index JSON |
| `TDL_BRAIN_MEMORY_DIR` | `data/memory` | Local memory |
| `TDL_BRAIN_CALLER` | `team` | `team` or `owner`; unknown is restricted |

## Run

```bash
npm run build
node packages/brain-mcp/bin/tdl-brain-mcp.js
```

Unknown audience pages are withheld from team callers. Asking for a restricted id returns the same not-found text as a miss.
