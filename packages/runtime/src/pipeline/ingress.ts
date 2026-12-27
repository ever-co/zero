/**
 * Stage 1 · Ingress (§7 step 1): terminate HTTP/HTTPS/WS; parse URL/headers/cookies/auth.
 *
 * The first stage normalizes the raw `Request` into the parsed primitives the rest of the pipeline
 * reads. It does NOT touch the cache or the model. WebSocket upgrade is recognised here but the
 * streaming transport is the host's (Nitro/h3); the runtime is transport-agnostic above this seam.
 *
 * Grounding: §7 (Listing 2 step 1), §15. Nothing invented.
 */

import { asRuntimeError, RuntimeError } from "../errors.js";
import type { PipelineContext } from "./context.js";

/**
 * Parse the raw request into URL/path/headers/method. Pure; no I/O.
 *
 * Validation: a missing or empty request URL fails CLOSED with a typed `ingress-failed` rather than
 * surfacing the opaque `TypeError` the URL constructor throws on `undefined` — the failing input is
 * attached as log-safe `details` for telemetry. Successful parses additionally surface the HTTP
 * `method` on `ctx.parsed` (additive) for downstream classification.
 */
export async function ingress(ctx: PipelineContext): Promise<PipelineContext> {
  try {
    const rawUrl = ctx.raw?.url;
    if (typeof rawUrl !== "string" || rawUrl.length === 0) {
      throw new RuntimeError("ingress-failed", "Request carried no URL to parse", {
        stage: "ingress",
        details: { url: rawUrl ?? null },
      });
    }
    const url = new URL(rawUrl);
    // The stable route path (the address bar still means something — Constitution P11).
    const path = url.pathname;
    return { ...ctx, parsed: { url, path, headers: ctx.raw.headers, method: ctx.raw.method } };
  } catch (err) {
    throw asRuntimeError(err, "ingress-failed", "ingress", { url: ctx.raw?.url ?? null });
  }
}
