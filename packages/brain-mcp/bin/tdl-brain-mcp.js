#!/usr/bin/env node
import { loadConfig } from "../src/config.js";
import { startStdio, startHttp } from "../src/server.js";

const config = loadConfig();

async function main() {
  if (config.httpEnabled) {
    // Optional HTTP alongside or instead of stdio when TDL_BRAIN_HTTP=1
    await startHttp(config);
    // If stdin looks like a pipe (MCP client), also attach stdio.
    if (!process.stdin.isTTY) {
      await startStdio(config);
    }
    return;
  }
  await startStdio(config);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
