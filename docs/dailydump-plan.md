# DAILYDUMP — decision memo for Greg

**Purpose:** Choose how the daily record is stored and who can see what, so Brain ingest stays clean and credits stay low.

**Recommendation:** Run a **Dec 14–16 pilot** of Option B (shared Team Files daily record + Greg Private carve-out), with Alex’s 5AM allow-list and Dot’s ChatGPT dump as inputs — not as the shared store itself.

---

## Side-by-side options

| | **A — ChatGPT dump as system of record** | **B — Shared Team Files daily record** (recommended) | **C — Everything in Greg Private** |
| --- | --- | --- | --- |
| **What it is** | Dot’s ChatGPT dump is the daily spine; agents read the dump | One shared daily note in Team Files; Brain refreshes from it | All daily detail stays in Greg Private only |
| **Shared Team Files** | Minimal / none | **Primary daily record** (ops facts, open desk, decisions) | None for daily |
| **Greg Private** | Unused for dump | **Net profit + personal only** | Everything, including ops |
| **Alex 5AM** | Parses dump ad hoc | **Allow-list** of fields to pull into shared page | Pulls only if Greg pastes |
| **Dot ChatGPT dump** | Source of truth | **Input** to the shared record (curated) | Optional personal aid |
| **Privacy** | Easy to leak PII/profit into agent context | Clear split: shared vs private | Safest for Greg, worst for team agents |
| **Agent retrieval** | Large noisy context | `brain_search` over a thin daily page | Agents cannot see ops daily |
| **Credit cost** | High (re-read dump) | Low (slice from Brain) | Low for agents (but blind) |
| **Ops collaboration** | Weak | Strong | Weak |

---

## Decision rules (pilot)

1. **Shared Team Files daily record** holds the team-visible day: weather/dispatch notes, open desk, approvals, blockers — **no** net profit, **no** credentials, **no** personal medical/family detail.
2. **Greg Private** holds net profit and personal items only.
3. **Alex 5AM allow-list** maps which dump fields may land on the shared page; everything else stays private or discarded.
4. **Dot ChatGPT dump** remains a capture tool; it is not the Brain store.
5. Agents always **`brain_search` / `brain_briefing`** instead of ingesting the raw dump.

---

## Dec 14–16 pilot

| Day | Goal |
| --- | --- |
| **Dec 14** | Stand up shared daily template + Greg Private carve-out; Alex allow-list v0 |
| **Dec 15** | Ingest one synthetic + one real day into Brain staging; privacy gate must pass |
| **Dec 16** | Charlie morning brief from `brain_briefing` + open desk; Greg review side-by-side vs dump |

**Exit criteria:** Shared page has no profit/credentials; Charlie brief is usable without opening the dump; Greg confirms Private still holds profit/personal.

**Non-goal for pilot:** Replacing Alex’s live refresh cutover (see `packages/brain-refresh`).
