import { z } from "zod";
import {
  estimateTokens,
  getRecord,
  loadMemories,
  notFoundMessage,
  retrieve,
} from "@tdl/brain-core";
import { loadCorpus } from "../corpus.js";
import {
  remember,
  correct,
  forget,
  searchMemory,
  listMemory,
} from "../lib/memory.js";

function callerOf(args, config) {
  return args.caller || config.caller || "team";
}

/**
 * @param {{ pagesDir: string, memoryDir: string, tokenBudget: number, caller?: string }} config
 */
export function createToolHandlers(config) {
  async function corpus() {
    return loadCorpus(config);
  }

  return {
    async brain_briefing(args = {}) {
      const focus = String(args.focus || "ops").toLowerCase();
      const data = await corpus();
      const mem = await searchMemory(config.memoryDir);
      const hits = retrieve(data, {
        query: focus,
        caller: callerOf(args, config),
        limit: 5,
      });

      const lines = [
        `# TDL Brain briefing`,
        ``,
        `Focus: ${focus}`,
        `Search the Brain first. Live lookup needed: ${hits.liveLookup.needed ? "yes" : "no"}`,
        hits.liveLookup.reason ? `Reason: ${hits.liveLookup.reason}` : "",
        ``,
        `## Focus hits`,
        ...(hits.hits.length
          ? hits.hits.map(
              (h) =>
                `- **${h.id}** (${h.source}, checked ${h.dateChecked || "unknown"}, ${h.authority}, ${h.audience}): ${h.snippet}`,
            )
          : ["- (no matches)"]),
        ``,
        `## Open memory`,
        ...(mem.slice(0, 5).map((m) => `- [${m.kind}] ${m.id}: ${m.text.slice(0, 120)}`) || [
          "- (none)",
        ]),
      ].filter((line) => line !== "");

      return {
        content: [{ type: "text", text: lines.join("\n") }],
        structuredContent: hits,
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
      const data = await corpus();
      const result = retrieve(data, {
        query,
        caller: callerOf(args, config),
        limit: Number(args.limit || 8),
      });
      const lines = [
        `# Search: ${query}`,
        `Hits: ${result.hitCount} · Brain first · live lookup: ${
          result.liveLookup.needed ? result.liveLookup.reason : "not needed"
        }`,
        ``,
        ...result.hits.map(
          (h) =>
            `## ${h.title} (\`${h.id}\`)\nsource ${h.source} · checked ${h.dateChecked || "unknown"} · ${h.authority} · ${h.audience}\n${h.snippet}\nwhy live lookup: ${h.liveLookupReason || "Brain answer is current enough"}\n`,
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
      const data = await corpus();
      const record = getRecord(data, id, callerOf(args, config));
      if (!record) {
        return {
          content: [{ type: "text", text: notFoundMessage() }],
          isError: true,
        };
      }
      return {
        content: [
          {
            type: "text",
            text: `# ${record.title}\n\nid: ${record.id}\nsource: ${record.source}\nchecked: ${record.checkedAt || "unknown"}\nauthority: ${record.authority}\naudience: ${record.audience}\ntokens≈${estimateTokens(record.body)}\n\n${record.body}`,
          },
        ],
        structuredContent: record,
      };
    },

    async brain_whats_new(args = {}) {
      const data = await corpus();
      const visible = retrieve(data, {
        query: "sop desk rain mulch",
        caller: callerOf(args, config),
        limit: 8,
      });
      const mem = await listMemory(config.memoryDir);
      const lines = [
        `# What's new`,
        ``,
        `## Visible Brain hits`,
        ...visible.hits.map((h) => `- ${h.dateChecked || "?"} · **${h.id}** — ${h.title}`),
        ``,
        `## Memory`,
        ...mem.slice(0, 10).map((m) => `- ${m.updatedAt || m.createdAt} · [${m.kind}] ${m.id}`),
      ];
      return {
        content: [{ type: "text", text: lines.join("\n") }],
        structuredContent: { hits: visible.hits, memory: mem },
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
        title: args.title,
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

export const toolDefs = [
  {
    name: "brain_briefing",
    description:
      "Shift briefing from the Brain. Search here before any live system.",
    inputSchema: {
      focus: z.string().optional().describe("Optional focus area"),
      caller: z.string().optional().describe("team or owner; unknown is restricted"),
    },
  },
  {
    name: "brain_search",
    description:
      "Search the Brain first. Returns ranked hits with source, date checked, authority, audience, and whether a narrow live lookup is needed.",
    inputSchema: {
      query: z.string().describe("Search query"),
      caller: z.string().optional().describe("team or owner; unknown is restricted"),
      limit: z.number().optional().describe("Max hits (default 8)"),
    },
  },
  {
    name: "brain_get",
    description: "Fetch one Brain record by id. Restricted records look like misses.",
    inputSchema: {
      id: z.string().describe("Record id"),
      caller: z.string().optional().describe("team or owner; unknown is restricted"),
    },
  },
  {
    name: "brain_whats_new",
    description: "List recently visible Brain hits and memory entries.",
    inputSchema: {
      since: z.string().optional().describe("ISO timestamp"),
      caller: z.string().optional(),
    },
  },
  {
    name: "brain_remember",
    description: "Store a durable note in Brain memory (credentials are redacted).",
    inputSchema: {
      text: z.string().describe("What to remember"),
      title: z.string().optional(),
      tags: z.union([z.array(z.string()), z.string()]).optional(),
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
      severity: z.string().optional(),
      source: z.string().optional(),
    },
  },
];

export { loadMemories };
