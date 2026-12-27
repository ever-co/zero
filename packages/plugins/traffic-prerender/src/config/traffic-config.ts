/**
 * The `ever.yml` `traffic:` block VALIDATOR (§45, FR-012/013/016, research D2/D4/D6) — declarative,
 * Agent-editable config, never code (Constitution §1).
 *
 * VENDORED from the spec contract (docs/specs/012-traffic-prerender/contracts/traffic-summary.schema.ts
 * `HeadPolicy` + `TrafficConfig`) per the repo's "spec contracts are vendored, not imported from
 * docs/specs/" rule — copied here so the package owns its schema with no path dependency on the spec
 * tree. Kept field-for-field with the contract so the two never drift.
 *
 * Secrets (e.g. a Cloudflare zone-analytics token) are referenced BY NAME and resolved through the
 * secrets provider, NEVER stored here (Constitution §9, FR-014) — this schema carries no secret fields.
 *
 * Grounding: §45, FR-012/013/016, research D2/D4/D6; contracts/traffic-summary.schema.ts. Nothing invented.
 */

import { z } from "zod";

/** Stable URL path or pattern (Constitution §11). */
export const RouteSchema = z.string().min(1);

/**
 * Origin of the demand signal (FR-012 default / FR-013 optional). Open set: the three first-party
 * sources, OR any registered `DemandSource` plugin token.
 */
export const DemandSourceIdSchema = z
  .enum(["request-log", "cloudflare-zone", "access-log"])
  .or(z.string().min(1));

/**
 * The head-bounding policy (FR-006/FR-016, research D2). Smallest set satisfying `maxRoutes` +
 * `bakeBudgetMs` while approaching `coverageTarget`. Mirrors ../policy/head-policy.ts `HeadPolicy`.
 */
export const HeadPolicySchema = z.object({
  /** Include routes until ~this fraction of traffic is covered (default 0.90). */
  coverageTarget: z.number().min(0).max(1).default(0.9),
  /** Hard cap — never exceeded, keeps the bake "seconds, not 30 minutes" (default 200). */
  maxRoutes: z.number().int().positive().default(200),
  /** Optional time/cost ceiling on the bake (ms). */
  bakeBudgetMs: z.number().int().positive().optional(),
  /** Optional cold-start pre-warm list when no summary exists yet (research D3). */
  seed: z.array(RouteSchema).optional(),
});

/**
 * The `traffic:` block in `ever.yml` — declarative, Agent-editable, never code (§45). All fields have
 * defaults so an empty `traffic: {}` (or an absent block via {@link parseTrafficConfig}) yields the
 * shipped defaults: the request-log source, weekly cadence, the default head policy, empty-head fallback.
 */
export const TrafficConfigSchema = z.object({
  /** Which `DemandSource` to read; default `request-log` (FR-012). */
  source: DemandSourceIdSchema.default("request-log"),
  /** Rollup cadence; weekly default (research D6, §76.6). */
  cadence: z.enum(["daily", "weekly", "monthly"]).default("weekly"),
  /** The head-bounding policy (coverage/cap/budget/seed). */
  policy: HeadPolicySchema.prefault({}),
  /** Behaviour when the summary is missing/corrupt: empty head, never fail the build (research D4). */
  onMissingSummary: z.enum(["empty-head", "fail-build"]).default("empty-head"),
});

export type HeadPolicyConfig = z.infer<typeof HeadPolicySchema>;
export type TrafficConfig = z.infer<typeof TrafficConfigSchema>;

/**
 * Parse + default-fill a `traffic:` config block (throws a `ZodError` on an invalid block, e.g. a
 * non-enum cadence). An ABSENT block (`undefined`) yields the full set of defaults — the `traffic:`
 * key is optional in `ever.yml`, and omitting it is the same as the shipped defaults.
 */
export function parseTrafficConfig(input: unknown): TrafficConfig {
  return TrafficConfigSchema.parse(input ?? {});
}

/**
 * Non-throwing parse: returns the Zod `ZodSafeParseResult` so a caller validating operator-supplied
 * config can branch (surface the issues) rather than try/catch. An absent block defaults like
 * {@link parseTrafficConfig}.
 */
export function safeParseTrafficConfig(input: unknown): z.ZodSafeParseResult<TrafficConfig> {
  return TrafficConfigSchema.safeParse(input ?? {});
}
