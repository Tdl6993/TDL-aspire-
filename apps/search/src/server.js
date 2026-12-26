import http from "node:http";
import { handleSearchRequest } from "./handler.js";

const port = Number(process.env.TDL_BRAIN_SEARCH_PORT || 8790);
const host = process.env.TDL_BRAIN_SEARCH_HOST || "127.0.0.1";

const server = http.createServer(async (req, res) => {
  const url = `http://${host}:${port}${req.url || "/"}`;
  const request = new Request(url, {
    method: req.method,
    headers: req.headers,
  });
  const response = await handleSearchRequest(request);
  res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
  res.end(Buffer.from(await response.arrayBuffer()));
});

server.listen(port, host, () => {
  console.error(`TDL Brain search listening on http://${host}:${port}`);
});
