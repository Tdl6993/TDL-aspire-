import path from "node:path";
import { fileURLToPath } from "node:url";
import { FIXTURE_ROOT } from "@tdl/brain-core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(__dirname, "..");
const workspaceRoot = path.resolve(packageRoot, "../..");

/**
 * Resolve Brain MCP runtime config from env.
 */
export function loadConfig() {
  const pagesDir = path.resolve(
    process.env.TDL_BRAIN_PAGES_DIR || path.join(workspaceRoot, "data/pages"),
  );
  const memoryDir = path.resolve(
    process.env.TDL_BRAIN_MEMORY_DIR || path.join(workspaceRoot, "data/memory"),
  );
  const reportsDir = path.resolve(
    process.env.TDL_BRAIN_REPORTS_DIR || path.join(FIXTURE_ROOT, "reports"),
  );
  const indexPath = path.resolve(
    process.env.TDL_BRAIN_INDEX_PATH || path.join(FIXTURE_ROOT, "index.json"),
  );
  const tokenBudget = Number(process.env.TDL_BRAIN_TOKEN_BUDGET || 4000);
  const caller = process.env.TDL_BRAIN_CALLER || "team";
  const httpEnabled =
    process.env.TDL_BRAIN_HTTP === "1" || process.env.TDL_BRAIN_HTTP === "true";
  const httpPort = Number(process.env.TDL_BRAIN_HTTP_PORT || 8787);
  const httpHost = process.env.TDL_BRAIN_HTTP_HOST || "127.0.0.1";

  return {
    pagesDir,
    memoryDir,
    reportsDir,
    indexPath,
    caller,
    tokenBudget: Number.isFinite(tokenBudget) && tokenBudget > 0 ? tokenBudget : 4000,
    httpEnabled,
    httpPort,
    httpHost,
  };
}
