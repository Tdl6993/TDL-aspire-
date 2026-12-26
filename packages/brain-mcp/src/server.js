import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import express from "express";
import { createToolHandlers, toolDefs } from "./tools/index.js";
import { loadConfig } from "./config.js";

/**
 * Build and register the MCP server.
 * @param {ReturnType<typeof loadConfig>} [config]
 */
export function createBrainMcpServer(config = loadConfig()) {
  const handlers = createToolHandlers(config);
  const server = new McpServer({
    name: "tdl-brain",
    version: "0.1.0",
  });

  for (const def of toolDefs) {
    const handler = handlers[/** @type {keyof typeof handlers} */ (def.name)];
    server.tool(def.name, def.description, def.inputSchema, async (args) => {
      try {
        return await handler(args || {});
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Error in ${def.name}: ${message}` }],
          isError: true,
        };
      }
    });
  }

  return { server, config, handlers };
}

/**
 * Primary transport: stdio.
 * @param {ReturnType<typeof loadConfig>} [config]
 */
export async function startStdio(config = loadConfig()) {
  const { server } = createBrainMcpServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}

/**
 * Optional HTTP JSON surface for local demos (not a full MCP Streamable HTTP impl).
 * Tools are POSTed to /tools/:name with a JSON body of arguments.
 * @param {ReturnType<typeof loadConfig>} [config]
 */
export async function startHttp(config = loadConfig()) {
  const { handlers } = createBrainMcpServer(config);
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      name: "tdl-brain-mcp",
      pagesDir: config.pagesDir,
      memoryDir: config.memoryDir,
      tokenBudget: config.tokenBudget,
    });
  });

  app.get("/tools", (_req, res) => {
    res.json(toolDefs.map((t) => ({ name: t.name, description: t.description })));
  });

  app.post("/tools/:name", async (req, res) => {
    const name = req.params.name;
    const handler = handlers[/** @type {keyof typeof handlers} */ (name)];
    if (!handler) {
      res.status(404).json({ error: `Unknown tool: ${name}` });
      return;
    }
    try {
      const result = await handler(req.body || {});
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  });

  await new Promise((resolve) => {
    app.listen(config.httpPort, config.httpHost, () => {
      console.error(
        `tdl-brain-mcp HTTP listening on http://${config.httpHost}:${config.httpPort}`
      );
      resolve(undefined);
    });
  });

  return app;
}
