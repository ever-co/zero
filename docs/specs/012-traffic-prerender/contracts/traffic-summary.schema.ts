/**
 * Contract: the committed traffic summary artifact + the `ever.yml` traffic config block.
 *
 * Feature: 012-traffic-prerender (TPR)
 * Traces: design §8.1 (.ever/traffic/ summary), §76.6 (summary@<date> commit),
 *         Appendix L.3 (Zod via Standard Schema is the MVP validator).
 *
 * This is a DESIGN SKETCH, not the shipped module. It defines the shape of the
 * diffable artifact written to `.ever/traffic/summary@<date>.json` (FR-002/003/004)
 * and the operator-facing config block in `ever.yml` (declarative YAML, never code —
 * constitution §1). The artifact is DATA only (NFR-003); nothing here is executable.
 *
 * ── AS-BUILT RECONCILIATION (additive; nothing below removed) ────────────────────
 * The capability shipped inside `@ever-zero/runtime`, not a standalone `@ever-zero/traffic`
 * package. The SHIPPED committed artifact is `TrafficArtifact { version, generatedAt,
 * routes }` (NOT this `TrafficSummary`), validated against the AUTHORITATIVE JSON Schema
 * `docs/specs/003-runtime-lifecycle/contracts/traffic-artifact.schema.json` and mirrored in
 * Zod at `packages/runtime/src/traffic/rollup.ts` (`TrafficArtifactSchema`,
 * `StrictTrafficArtifactSchema`, `RouteDemandSchema`). Field-name mapping:
 *   TrafficSummary.routes[].count       → RouteDemand.requestCount
 *   TrafficSummary.routes[].tierMix     → RouteDemand.tierHits
 *   TrafficSummary.routes[].avgCost     → RouteDemand.generationCostMs (+ generationCostUsd?)
 *   TrafficSummary.routes[].share       → not persisted (computed by the selector)
 *   TrafficSummary.{windowStart,windowEnd,dataVersion,source,totalRequests}
 *                                       → not top-level in the shipped artifact (gap G2)
 *   RouteDemand (shipped) ADDS          → prebakeCandidate?: boolean (promotion 2→0 mark)
 * The `HeadPolicy` (coverage/cap/budget/seed) and `TrafficConfig` (`traffic:` block)
 * below are DESIGN INTENT not yet wired: the shipped head bound is the fixed
 * `DEFAULT_PREBAKE_HEAD = 20` in `packages/runtime/src/tiers/tier0-prebake.ts`
 * (research.md "Known gaps / follow-ups" G1, G2). This sketch remains the target shape.
 */

import { z } from 'zod';

/** Stable URL path or pattern the request resolved to (constitution §11). */
export const Route = z.string().min(1);

/** Render tier that served a request (§8, Table 3). */
export const Tier = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);

/** Origin of the demand signal (FR-012 default / FR-013 optional). */
export const DemandSourceId = z
  .enum(['request-log', 'cloudflare-zone', 'access-log'])
  .or(z.string().min(1)); // open set: any registered DemandSource plugin token

/** One aggregated per-route row inside a summary. */
export const RouteDemand = z.object({
  route: Route,
  count: z.number().int().nonnegative(),
  /** count / totalRequests — drives the coverage target (research D2). */
  share: z.number().min(0).max(1),
  lastSeen: z.string().datetime(),
  /** how the route was served, e.g. { "0": 10, "1": 90 } (hit/miss distribution). */
  tierMix: z.record(z.string(), z.number().int().nonnegative()),
  avgCost: z.number().nonnegative(),
});

/**
 * The committed artifact: `.ever/traffic/summary@<date>.json` (FR-003).
 * One per scheduled rollup cycle (§76.6). Reviewable + revertible (FR-004/011).
 */
export const TrafficSummary = z
  .object({
    version: z.literal(1),
    generatedAt: z.string().datetime(), // the @<date> in the filename
    windowStart: z.string().datetime(),
    windowEnd: z.string().datetime(),
    dataVersion: z.string().min(1), // repo tree hash this was rolled against (§75.2)
    source: DemandSourceId,
    totalRequests: z.number().int().nonnegative(),
    routes: z.array(RouteDemand),
  })
  .refine(
    (s) => s.routes.reduce((n, r) => n + r.count, 0) === s.totalRequests,
    { message: 'Σ routes[].count must equal totalRequests' },
  )
  .refine(
    (s) => new Set(s.routes.map((r) => r.route)).size === s.routes.length,
    { message: 'routes must be unique by route' },
  );

/**
 * The head-bounding policy (FR-006/FR-016, research D2).
 * Smallest set satisfying maxRoutes + bakeBudgetMs while approaching coverageTarget.
 */
export const HeadPolicy = z.object({
  /** include routes until ~this fraction of traffic is covered (default 0.90). */
  coverageTarget: z.number().min(0).max(1).default(0.9),
  /** hard cap — never exceeded, keeps bake "seconds, not 30 minutes" (default 200). */
  maxRoutes: z.number().int().positive().default(200),
  /** optional time/cost ceiling on the bake. */
  bakeBudgetMs: z.number().int().positive().optional(),
  /** optional cold-start pre-warm list when no summary exists yet (research D3). */
  seed: z.array(Route).optional(),
});

/**
 * The `traffic:` block in `ever.yml` — declarative, Agent-editable, never code (§45).
 * Secrets (e.g. a Cloudflare zone-analytics token) are referenced BY NAME and resolved
 * through the secrets provider, never stored here (constitution §9).
 */
export const TrafficConfig = z.object({
  /** which DemandSource to read; default request-log (FR-012). */
  source: DemandSourceId.default('request-log'),
  /** rollup cadence; weekly default (research D6, §76.6). */
  cadence: z.enum(['daily', 'weekly', 'monthly']).default('weekly'),
  policy: HeadPolicy.default({}),
  /** behaviour when the summary is missing/corrupt: empty head, never fail (research D4). */
  onMissingSummary: z.enum(['empty-head', 'fail-build']).default('empty-head'),
});

export type TrafficSummary = z.infer<typeof TrafficSummary>;
export type RouteDemand = z.infer<typeof RouteDemand>;
export type HeadPolicy = z.infer<typeof HeadPolicy>;
export type TrafficConfig = z.infer<typeof TrafficConfig>;
