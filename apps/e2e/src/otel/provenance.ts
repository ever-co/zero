/**
 * @ever-zero/e2e — provenance keys carried on every span (FR-019, NFR-005).
 *
 * Mirrors `contracts/observability.contract.ts` `ProvenanceKeys`. Together these keys form the
 * REPLAY RECIPE: pinning the triple (intent, dataVersion, seed) + the model/kit/cache context
 * reproduces the exact response offline (§76.2). Feature-013 rollback rests on the same keys.
 */

import { z } from "zod";

/** The render tier (§7): 0 prebake, 1 cached, 2 template-fill, 3 synthesis. */
export const RenderTierLiteral = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);

/** Cache outcome (Principle 4): exact hit, semantic hit, or a miss that forced inference. */
export const CacheOutcome = z.enum(["hit-exact", "hit-semantic", "miss"]);

/** Provenance keys — present on EVERY span (FR-019, NFR-005). */
export const ProvenanceKeys = z.object({
  intent: z.object({
    name: z.string(),
    params: z.record(z.string(), z.string()).optional(),
  }),
  groundingSnapshot: z.string(),
  dataVersion: z.string(), // ever.data@vNNN (content hash, §10)
  modelVersion: z.string(),
  kitVersion: z.string(), // kit@vNN
  seed: z.string(),
  tier: RenderTierLiteral,
  cache: CacheOutcome,
});
export type ProvenanceKeys = z.infer<typeof ProvenanceKeys>;

/** OTel span-attribute namespace prefix for Ever Zero keys (so they cluster in any backend). */
export const PROVENANCE_ATTR_PREFIX = "ever." as const;

/** Options for {@link provenanceAttributes}; defaults reproduce the current attribute encoding. */
export interface ProvenanceAttributeOptions {
  /**
   * Span-attribute namespace prefix (default {@link PROVENANCE_ATTR_PREFIX} = `"ever."`). Lets a
   * deployment cluster the keys under a different namespace without forking this function.
   */
  readonly prefix?: string;
  /** Separator joining intent params into the `intent.params` attribute (default `","`). */
  readonly paramSeparator?: string;
}

/**
 * Flatten provenance keys into OTel-style string attributes (every span carries them, FR-019). The
 * exporter copies these onto the span; an unconfigured exporter simply never reads them (no-op).
 *
 * Backward-compatible: called with just the keys it produces the historical `ever.*` attribute set
 * with comma-joined params. Pass {@link ProvenanceAttributeOptions} to retarget the prefix/separator.
 */
export function provenanceAttributes(
  p: ProvenanceKeys,
  options: ProvenanceAttributeOptions = {},
): Record<string, string | number> {
  const prefix = options.prefix ?? PROVENANCE_ATTR_PREFIX;
  const paramSeparator = options.paramSeparator ?? ",";
  const params = p.intent.params
    ? Object.entries(p.intent.params)
        .map(([k, v]) => `${k}=${v}`)
        .join(paramSeparator)
    : "";
  return {
    [`${prefix}intent`]: p.intent.name,
    [`${prefix}intent.params`]: params,
    [`${prefix}grounding_snapshot`]: p.groundingSnapshot,
    [`${prefix}data_version`]: p.dataVersion,
    [`${prefix}model_version`]: p.modelVersion,
    [`${prefix}kit_version`]: p.kitVersion,
    [`${prefix}seed`]: p.seed,
    [`${prefix}tier`]: p.tier,
    [`${prefix}cache`]: p.cache,
  };
}
