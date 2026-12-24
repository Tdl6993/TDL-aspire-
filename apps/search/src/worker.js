import { handleSearchRequest } from "./handler.js";

/**
 * Local/demo Worker wrapper. Do not deploy. Retrieval is @tdl/brain-core.
 * The Node server in server.js is the supported way to run this app.
 */
export default {
  async fetch(request) {
    return handleSearchRequest(request);
  },
};
