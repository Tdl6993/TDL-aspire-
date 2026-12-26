# TDL Brain credit playbook

Spend credits on **decisions and actions**, not on re-reading the inbox.

## 1. Retrieve a slice — not the inbox

- Prefer `brain_search` / `brain_get` / `brain_briefing` with a **token budget** (default 4000).
- Do not paste DAILYDUMP, full mail threads, or entire Team Files folders into the model context.
- If search truncates, narrow the query; do not raise the budget casually.

## 2. Split memory vs action

| Layer | Tools | When |
| --- | --- | --- |
| **Memory** | `brain_remember`, `brain_correct`, `brain_forget`, `brain_report` | Durable facts, corrections, ops reports |
| **Retrieval** | `brain_search`, `brain_get`, `brain_briefing`, `brain_whats_new` | Before answering or acting |
| **Action** | Domain MCPs (mail, calendar, accounting, Asana, …) | Only after Brain retrieval |

Agents in `agents/` keep **narrow** action sets and always Brain-search first.

## 3. Model routing

| Job | Prefer | Avoid |
| --- | --- | --- |
| Keyword / SOP lookup | Brain MCP + small/fast model | Frontier model over full dump |
| Morning brief assembly | `brain_briefing` then short rewrite | Multi-tool inbox crawl |
| Irreversible actions (send, pay, delete) | Strong model + human confirm | Autopilot from memory alone |
| Bulk classify / refresh | Scripts (`brain-refresh`), not chat turns | Agent loops over every file |

## 4. Habit checklist

1. `brain_search` (or briefing) before any domain tool  
2. Act with the minimum action MCP  
3. `brain_remember` only what should survive the session  
4. Never put net profit or credentials in shared pages  

See also: `docs/architecture.md`, `.cursor/rules/tdl-brain-credits.mdc`.
