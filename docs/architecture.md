# TDL Brain architecture

Path C: a shared **Brain store** that agents retrieve from, instead of stuffing every chat with the full inbox.

## Layers

```
sources → ingest → brain store → MCP → action MCPs
```

### 1. Sources

Operational truth: SOPs, desk notes, decisions, Team Files daily records, approved checklists. Personal/net-profit material stays out of the shared store (Greg Private).

### 2. Ingest / refresh

A daily generator that runs elsewhere is the only writer of the Markdown reports. `packages/brain-refresh` is reference/test-only and must not be scheduled. Index updates use create-only versioned releases in `@tdl/brain-core`.

### 3. Brain store

Markdown pages under `data/pages` (or R2 / Team Files mirror). Memory notes under `data/memory`. Fixtures only in this repo — no real customer data.

### 4. MCP (read + remember)

`@tdl/brain-mcp` exposes Apex-aligned tools over stdio (optional HTTP for demos):

- `brain_briefing`, `brain_search`, `brain_get`, `brain_whats_new`
- `brain_remember`, `brain_correct`, `brain_forget`, `brain_report`

Search is **token-budgeted** (default 4000) so agents pull a slice, not the corpus.

### 5. Action MCPs

Narrow domain agents (sales / ops / accounting) call Brain first, then action tools (mail, calendar, accounting, etc.). Credit playbook: retrieve → decide → act; do not re-ingest the inbox each turn.

## Related surfaces

| Surface | Role |
| --- | --- |
| `apps/search` | Human private/team search UI |
| `agents/*.md` | Narrow tool sets + always `brain_search` first |
| `docs/credit-playbook.md` | Model routing + memory vs action |
| `docs/dailydump-plan.md` | DAILYDUMP decision memo |

## Trust boundaries

- Shared pages: no net profit, no credentials
- Greg Private: net profit + personal only
- Search Worker: not public without auth
