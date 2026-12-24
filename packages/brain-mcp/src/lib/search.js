/** Re-export the single retrieval implementation from @tdl/brain-core. */
export { retrieve, estimateTokens } from "@tdl/brain-core";

export function searchPages() {
  throw new Error("searchPages was removed; use retrieve() from @tdl/brain-core");
}
