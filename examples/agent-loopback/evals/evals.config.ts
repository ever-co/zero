/** 059 FR-006. Explicitly local credentials for the example's isolated server. */
import { defineEvalConfig } from "eve/evals";

export default defineEvalConfig({
  targetAuth({ kind }) {
    const seed = process.env.EVE_ROUTE_AUTH_TOKEN;
    if (kind !== "local" || !seed) throw new Error("Expected an isolated local evaluation server");
    return { bearer: seed };
  },
});
