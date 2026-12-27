/**
 * Per-route cache policy (§10 "per-tier policies"; FR-022).
 *
 * The Zod schema is the Standard-Schema default (Appendix L.3) so the policy shape is
 * validator-checkable and round-trips from declarative `ever.yml`. Defaults are conservative:
 * exact-match-only OFF, shared namespace, no semantic floor set unless the route declares one.
 *
 * The semantic threshold + TTL DEFAULTS are genuine doc gaps (§10 says "conservative" with no
 * number) — see TODO(M-clarify). We apply a safe, overridable fallback rather than guessing a
 * binding value; the binding default is routed to Governance.
 */

import { z } from "zod";
import type { CacheNamespace, CachePolicy } from "../types.js";

/**
 * The Standard-Schema (Zod) policy schema — parses + defaults a per-route policy from config.
 * exactMatchOnly defaults false; namespace defaults "shared".
 */
export const CachePolicySchema = z.object({
  /** Disable L2 semantic serving for high-stakes routes (checkout/legal) — §10, FR-022. */
  exactMatchOnly: z.boolean().default(false),
  /** Bounds staleness. TODO(M-clarify): §10 gives no binding default number. */
  ttlSeconds: z.number().int().positive().optional(),
  /** Shared (anon/crawler) vs per-visitor (personalized; PII out of shared layers) — §10. */
  namespace: z.enum(["shared", "per-visitor"]).default("shared"),
  /** L2 similarity floor. TODO(M-clarify): §10 says "conservative", no binding number. */
  semanticThreshold: z.number().min(0).max(1).optional(),
  /**
   * Cross-audience generation reuse (FR-025): a generation paid once is reused across audiences by
   * fanning the miss-path cache fill out to the sibling-audience keys. Defaults to `true` (the §55
   * "paid once, projected per audience" economics). Set `false` to opt a route out. — FR-025, §55.
   */
  crossAudienceReuse: z.boolean().default(true),
});

/** Inferred policy type — structurally identical to `CachePolicy` in types.ts. */
export type CachePolicyInput = z.input<typeof CachePolicySchema>;

/**
 * Conservative fallback used when a route declares no semantic threshold but L2 is enabled.
 * Deliberately high to minimise the §10 "semantic false hit" correctness hazard. This is a
 * SAFE default, NOT a binding decision — TODO(M-clarify) routes the binding value to Governance.
 */
export const DEFAULT_SEMANTIC_THRESHOLD = 0.92;

/**
 * The default policy for any route without an explicit entry: shared, exact+semantic on.
 * Frozen so the shared singleton can never be mutated by a caller (a resolver returns it directly).
 */
export const DEFAULT_POLICY: CachePolicy = Object.freeze({
  exactMatchOnly: false,
  namespace: "shared" as CacheNamespace,
});

/**
 * Parse + normalize a single route policy from declarative config into a runtime `CachePolicy`.
 * Throws (via Zod) on a malformed policy so misconfiguration fails at boot, not on the hot path.
 */
export function parsePolicy(raw: unknown): CachePolicy {
  const parsed = CachePolicySchema.parse(raw);
  const policy: CachePolicy = {
    exactMatchOnly: parsed.exactMatchOnly,
    namespace: parsed.namespace,
    crossAudienceReuse: parsed.crossAudienceReuse,
  };
  if (parsed.ttlSeconds !== undefined) policy.ttlSeconds = parsed.ttlSeconds;
  if (parsed.semanticThreshold !== undefined) policy.semanticThreshold = parsed.semanticThreshold;
  return policy;
}

/** Options for {@link PolicyResolver}. All optional; omitting them preserves prior behaviour. */
export interface PolicyResolverOptions {
  /**
   * The L2 similarity floor applied when a resolved policy declares none. Defaults to
   * {@link DEFAULT_SEMANTIC_THRESHOLD}. Lets a deployment tune the conservative fallback in ONE
   * place without editing every route policy.
   */
  defaultSemanticThreshold?: number;
}

/**
 * A frozen resolver over the boot-time `RuntimeConfig.cachePolicy` map. Resolution is
 * longest-prefix: a policy declared for "/jobs" applies to "/jobs/:id" unless the latter
 * declares its own. Falls back to DEFAULT_POLICY.
 *
 * The route→policy entries are pre-sorted longest-first at construction so prefix resolution is a
 * single early-returning scan rather than an O(n) "find the max" pass on every hot-path lookup.
 */
export class PolicyResolver {
  private readonly policies: ReadonlyMap<string, CachePolicy>;
  /** Entries pre-sorted by descending pattern length for early-return longest-prefix matching. */
  private readonly byLengthDesc: ReadonlyArray<readonly [pattern: string, policy: CachePolicy]>;
  private readonly defaultSemanticThreshold: number;

  constructor(rawByRoute: Record<string, unknown> = {}, options: PolicyResolverOptions = {}) {
    const map = new Map<string, CachePolicy>();
    for (const [route, raw] of Object.entries(rawByRoute)) {
      map.set(route, parsePolicy(raw));
    }
    this.policies = map;
    this.byLengthDesc = [...map.entries()].sort((a, b) => b[0].length - a[0].length);
    this.defaultSemanticThreshold =
      options.defaultSemanticThreshold ?? DEFAULT_SEMANTIC_THRESHOLD;
  }

  /** Resolve the effective policy for a route (exact, then longest matching prefix, then default). */
  policyFor(route: string): CachePolicy {
    const exact = this.policies.get(route);
    if (exact) return exact;

    // Pre-sorted longest-first → the FIRST prefix match is the longest match; return immediately.
    for (const [pattern, policy] of this.byLengthDesc) {
      if (route === pattern || route.startsWith(`${pattern}/`)) return policy;
    }
    return DEFAULT_POLICY;
  }

  /** The effective L2 similarity floor for a route, applying the conservative fallback. */
  semanticThreshold(route: string): number {
    return this.policyFor(route).semanticThreshold ?? this.defaultSemanticThreshold;
  }
}
