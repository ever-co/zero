/**
 * Stage 3 · Ground (§7 step 3, §13, §55 step 3): retrieve grounding; compute the data-version hash.
 *
 * Ground calls the resolved GroundingProvider for the request-scoped slice of data, then computes
 * a CONTENT-HASH data version over it — the truth that keys and invalidates the cache (§13.1).
 *
 * Subtlety: grounding feeds the cache KEY (via dataVersion), so we must ground BEFORE the cache
 * probe to know which data version to look for. But the EXPENSIVE retrieval cost is bounded — a
 * GroundingProvider returns provenance pointers, not a model call. The model (generate) still only
 * runs on a miss, AFTER the probe (§7). Grounding is the cheap deterministic step that precedes it.
 *
 * INVARIANTS:
 *  - scoped to THIS request only — no cross-tenant context (FR-004).
 *  - sources are UNTRUSTED — never injected as instructions to the model (NFR-003).
 *
 * Grounding: §7 step 3, §13, §13.1, §55 step 3, FR-004, NFR-003. Nothing invented.
 */

import { createHash } from "node:crypto";
import { asRuntimeError, RuntimeError } from "../errors.js";
import type { GroundingProvider } from "../providers.js";
import type { GroundingRef, GroundingSnapshot } from "../types.js";
import type { PipelineContext } from "./context.js";

/**
 * The default hex length of a data version — a truncation of the SHA-256 digest. 16 hex chars (64
 * bits) is ample collision-resistance for a cache-key version field while keeping keys compact (§10).
 * Configurable via {@link computeDataVersion}'s `length` argument for deployments that want more.
 */
export const DEFAULT_DATA_VERSION_LENGTH = 16;

/**
 * Compute the content-hash data version over a set of grounding refs. Stable + order-independent
 * AND duplicate-insensitive, so the same data yields the same version regardless of retrieval order
 * or repeated rows (§13.1). The version is a truncated SHA-256 over the canonical `kind:uri` lines.
 *
 * @param refs the grounding refs whose content identity defines the version
 * @param length how many leading hex chars of the digest to keep (default
 *   {@link DEFAULT_DATA_VERSION_LENGTH}); clamped to the digest's 64-char width
 */
export function computeDataVersion(
  refs: GroundingRef[],
  length: number = DEFAULT_DATA_VERSION_LENGTH,
): string {
  const canonical = [...new Set(refs.map((r) => `${r.kind}:${r.uri}`))].sort().join("\n");
  const digest = createHash("sha256").update(canonical).digest("hex");
  const clamped = Math.max(1, Math.min(Math.trunc(length), digest.length));
  return digest.slice(0, clamped);
}

/** Build the grounding stage bound to a resolved GroundingProvider (boot-injected, §75.3). */
export function makeGround(grounding: GroundingProvider) {
  return async function ground(ctx: PipelineContext): Promise<PipelineContext> {
    if (!ctx.request) {
      throw new RuntimeError("grounding-failed", "Ground ran before Resolve produced a request", {
        stage: "ground",
      });
    }
    try {
      const { intent, route } = ctx.request;
      const query = [route, intent.collection ?? "", ...Object.values(intent.filters ?? {})]
        .filter(Boolean)
        .join(" ");

      const rows = await grounding.retrieve(query, intent.filters);
      // The GroundingProvider returns repo-path rows; map to provenance refs (UNTRUSTED — NFR-003).
      // Defensive: a row missing BOTH `uri` and `id` carries no provenance pointer, so it cannot
      // anchor a faithfulness claim — skip it rather than minting a ref with an `undefined` uri that
      // would silently fail validation downstream (FR-010).
      const sources: GroundingRef[] = [];
      for (const row of rows) {
        const uri = row.uri ?? row.id;
        if (typeof uri === "string" && uri.length > 0) {
          sources.push({ uri, kind: "collection" });
        }
      }

      const snapshot: GroundingSnapshot = {
        sources,
        dataVersion: computeDataVersion(sources),
      };
      return { ...ctx, snapshot };
    } catch (err) {
      throw asRuntimeError(err, "grounding-failed", "ground");
    }
  };
}
