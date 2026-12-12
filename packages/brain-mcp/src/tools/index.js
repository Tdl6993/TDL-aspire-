import { z } from "zod";
import { loadPages, findPage } from "../lib/pages.js";
import { searchPages, estimateTokens } from "../lib/search.js";
import {
  remember,
  correct,
  forget,
  searchMemory,
  listMemory,
} from "../lib/memory.js";
import { checkSharedPagePrivacy } from "../lib/privacy.js";

/**
 * @param {{ pagesDir: string, memoryDir: string, tokenBudget: number }} config
 */
export function createToolHandlers(config) {
  async function pages() {
    return loadPages(config.pagesDir);
  }

  return {
    async brain_briefing(args = {}) {
      const focus = String(args.focus || "ops").toLowerCase();
      const all = await pages();
      const mem = await searchMemory(config.memoryDir);
      const recent = [...all]
        .sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)))
        .slice(0, 5);
      const focusHits = searchPages(all, focus, {
        tokenBudget: Math.min(1500, config.tokenBudget),
        limit: 5,
      });

      const lines = [
        `# TDL Brain briefing`,
        ``,
        `Focus: ${focus}`,
        `Pages loaded: ${all.length}`,
        `Active memories: ${mem.filter((m) => m.kind !== "forgotten").length}`,
        ``,
        `## Recently updated`,
        ...recent.map((p) => `- ${p.id} — ${p.title} (${p.mtime || "unknown"})`),
        ``,
        `## Focus hits`,
        ...(focusHits.hits.length
          ? focusHits.hits.map((h) => `- **${h.id}**: ${h.snippet}`)
          : ["- (no matches)"]),
        ``,
        `## Open memory`,
        ...(mem.slice(0, 5).map((m) => `- [${m.kind}] ${m.id}: ${m.text.slice(0, 120)}`) ||
          ["- (none)"]),
      ];

      const text = lines.join("\n");
      return {
        content: [{ type: "text", text }],
        structuredContent: {
          focus,
          pageCount: all.length,
          memoryCount: mem.length,
          recent: recent.map((p) => ({ id: p.id, title: p.title, mtime: p.mtime })),
          hits: focusHits.hits,
        },
      };
    },

    async brain_search(args) {
      const query = String(args.query || "").trim();
      if (!query) {
        return {
          content: [{ type: "text", text: "query is required" }],
          isError: true,
        };
      }
      const budget = Number(args.token_budget || config.tokenBudget);
      const all = await pages();
      const result = searchPages(all, query, {
        tokenBudget: budget,
        limit: Number(args.limit || 20),
      });
      const lines = [
        `# Search: ${query}`,
        `Hits: ${result.hits.length} · tokens≈${result.tokensUsed}/${budget}` +
          (result.truncated ? " · truncated" : ""),
        ``,
        ...result.hits.map(
          (h) => `## ${h.title} (\`${h.id}\`)\nscore ${h.score} · ~${h.tokens} tok\n${h.snippet}\n`
        ),
      ];
      return {
        content: [{ type: "text", text: lines.join("\n") }],
        structuredContent: result,
      };
    },

    async brain_get(args) {
      const id = String(args.id || args.path || "").trim();
      if (!id) {
        return {
          content: [{ type: "text", text: "id is required" }],
          isError: true,
        };
      }
      const all = await pages();
      const page = findPage(all, id);
      if (!page) {
        return {
          content: [{ type: "text", text: `Page not found: ${id}` }],
          isError: true,
        };
      }
      const privacy = checkSharedPagePrivacy(page.body);
      const header = privacy.ok
        ? ""
        : `> Privacy warning: ${privacy.reasons.join("; ")}\n\n`;
      return {
        content: [
          {
            type: "text",
            text: `${header}# ${page.title}\n\nid: ${page.id}\npath: ${page.path}\nmtime: ${page.mtime}\ntokens≈${estimateTokens(page.body)}\n\n${page.body}`,
          },
        ],
        structuredContent: {
          id: page.id,
          title: page.title,
          path: page.path,
          mtime: page.mtime,
          privacy,
          body: page.body,
        },
      };
    },

    async brain_whats_new(args = {}) {
      const since = args.since ? new Date(String(args.since)) : null;
      const all = await pages();
      const filtered = since && !Number.isNaN(since.getTime())
        ? all.filter((p) => p.mtime && new Date(p.mtime) >= since)
        : [...all].sort((a, b) => String(b.mtime).localeCompare(String(a.mtime))).slice(0, 15);

      const mem = await listMemory(config.memoryDir);
      const memRecent = [...mem]
        .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))
        .slice(0, 10);

      const lines = [
        `# What's new`,
        since ? `Since: ${since.toISOString()}` : `Latest page updates`,
        ``,
        `## Pages`,
        ...filtered.map((p) => `- ${p.mtime || "?"} · **${p.id}** — ${p.title}`),
        ``,
        `## Memory`,
        ...memRecent.map(
          (m) => `- ${m.updatedAt || m.createdAt} · [${m.kind}] ${m.id}: ${m.text.slice(0, 100)}`
        ),
      ];
      return {
        content: [{ type: "text", text: lines.join("\n") }],
        structuredContent: {
          pages: filtered.map((p) => ({ id: p.id, title: p.title, mtime: p.mtime })),
          memory: memRecent,
        },
      };
    },

    async brain_remember(args) {
      const text = String(args.text || "").trim();
      if (!text) {
        return {
          content: [{ type: "text", text: "text is required" }],
          isError: true,
        };
      }
      const tags = Array.isArray(args.tags)
        ? args.tags.map(String)
        : String(args.tags || "")
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean);
      const entry = await remember(config.memoryDir, {
        kind: "memory",
        text,
        tags,
        meta: args.meta && typeof args.meta === "object" ? args.meta : {},
      });
      return {
        content: [{ type: "text", text: `Remembered ${entry.id}` }],
        structuredContent: entry,
      };
    },

    async brain_correct(args) {
      const id = String(args.id || "").trim();
      const text = String(args.text || args.correction || "").trim();
      if (!id || !text) {
        return {
          content: [{ type: "text", text: "id and text are required" }],
          isError: true,
        };
      }
      const entry = await correct(config.memoryDir, id, text);
      if (!entry) {
        return {
          content: [{ type: "text", text: `Memory not found: ${id}` }],
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text: `Corrected ${entry.id}` }],
        structuredContent: entry,
      };
    },

    async brain_forget(args) {
      const id = String(args.id || "").trim();
      if (!id) {
        return {
          content: [{ type: "text", text: "id is required" }],
          isError: true,
        };
      }
      const entry = await forget(config.memoryDir, id);
      if (!entry) {
        return {
          content: [{ type: "text", text: `Memory not found: ${id}` }],
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text: `Forgot ${entry.id}` }],
        structuredContent: entry,
      };
    },

    async brain_report(args) {
      const text = String(args.text || args.issue || "").trim();
      if (!text) {
        return {
          content: [{ type: "text", text: "text is required" }],
          isError: true,
        };
      }
      const entry = await remember(config.memoryDir, {
        kind: "report",
        text,
        tags: ["report", ...(Array.isArray(args.tags) ? args.tags.map(String) : [])],
        meta: {
          severity: args.severity || "info",
          source: args.source || "mcp",
        },
      });
      return {
        content: [{ type: "text", text: `Reported ${entry.id}` }],
        structuredContent: entry,
      };
    },
  };
}

/** MCP tool descriptors (name, description, zod shape for SDK). */
export const toolDefs = [
  {
    name: "brain_briefing",
    description:
      "Morning / shift briefing from TDL Brain pages and memory. Prefer this before open-desk work.",
    inputSchema: {
      focus: z
        .string()
        .optional()
        .describe("Optional focus area, e.g. ops, sales, accounting"),
    },
  },
  {
    name: "brain_search",
    description:
      "Token-budgeted search over Brain markdown pages. Always use before guessing SOPs or facts.",
    inputSchema: {
      query: z.string().describe("Search query"),
      token_budget: z
        .number()
        .optional()
        .describe("Max tokens for hit payloads (default 4000)"),
      limit: z.number().optional().describe("Max hits (default 20)"),
    },
  },
  {
    name: "brain_get",
    description: "Fetch a single Brain page by id or relative path.",
    inputSchema: {
      id: z.string().describe("Page id or relative path (without or with .md)"),
    },
  },
  {
    name: "brain_whats_new",
    description: "List recently updated pages and memory entries.",
    inputSchema: {
      since: z
        .string()
        .optional()
        .describe("ISO timestamp; if omitted, returns latest updates"),
    },
  },
  {
    name: "brain_remember",
    description: "Store a durable note in Brain memory (credentials are redacted).",
    inputSchema: {
      text: z.string().describe("What to remember"),
      tags: z
        .union([z.array(z.string()), z.string()])
        .optional()
        .describe("Tags as array or comma-separated string"),
    },
  },
  {
    name: "brain_correct",
    description: "Replace an existing memory entry with a correction.",
    inputSchema: {
      id: z.string().describe("Memory id"),
      text: z.string().describe("Corrected text"),
    },
  },
  {
    name: "brain_forget",
    description: "Soft-delete a memory entry (kept as forgotten for audit).",
    inputSchema: {
      id: z.string().describe("Memory id"),
    },
  },
  {
    name: "brain_report",
    description: "File a report/issue into Brain memory for ops follow-up.",
    inputSchema: {
      text: z.string().describe("Issue or report body"),
      severity: z.string().optional().describe("info | warn | critical"),
      source: z.string().optional().describe("Where the report came from"),
    },
  },
];
