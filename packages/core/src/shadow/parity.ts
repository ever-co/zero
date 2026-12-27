/**
 * @ever-zero/core · shadow/parity.ts — the parity-eval + cut-over-bar contracts (014-shadow-mode §24.2).
 *
 * `ParityScore` (per-route content parity + warm latency vs origin; a running §24.2 benchmark), the
 * `ParityScorer` interface (continuous, NOT one-shot — FR-010; a mutation route is NEVER scored —
 * FR-013), and `CutoverBar` (the parity threshold a route must clear, with `requireBoundDataSource`
 * for bind-before-promote — R3).
 *
 * PURE TYPES ONLY — NO vendor dependency, NO `zod` value import (the @ever-zero/core vendor-free invariant,
 * D4s / FR-016 / Constitution Principle 8). The Zod VALIDATION sketches (`contentParity` constrained
 * to [0,1] etc.) live in `@ever-zero/shadow` (`src/schemas.ts`); they mirror these types 1:1.
 */

import type { LearnedRoute } from "./learn.js";
import type { OriginSite, ShadowRender } from "./proxy.js";

// ---------------------------------------------------------------------------
// ParityScore (FR-010; §24.2)
// ---------------------------------------------------------------------------

/**
 * A per-route, over-time measure of how closely the shadow render matches the origin response; the
 * eval that gates cut-over — a running §24.2 (FR-010). A series is retained over time (FR-010,
 * FR-018). Mutation routes carry NO parity score (never replayed) and are reported as excluded.
 */
export interface ParityScore {
  routePattern: string;
  tenantId: string;
  /** content diff + coverage, 0..1 (§24.2). */
  contentParity: number;
  /** warm latency relative to origin, e.g. 0.4 = 0.4× (a smaller-is-better ratio). */
  latencyVsOrigin: number;
  /** continuous time-series, not one-shot (FR-010). */
  scoredAt: string;
}

// ---------------------------------------------------------------------------
// CutoverBar (R2, R3)
// ---------------------------------------------------------------------------

/**
 * The parity threshold a route must clear to be eligible for promotion. Owner-set; never
 * auto-applied (Principle 10, NFR-004). A route is `eligible` only when its latest `ParityScore`
 * meets the bar AND (if `requireBoundDataSource`) `boundDataSourceRef` is set.
 */
export interface CutoverBar {
  /** Per-route override; omitted ⇒ default bar. */
  routePattern?: string;
  /**
   * Minimum content parity to clear the bar.
   * TODO(R2 — spec Clarification 1 / research.md "Open items"): the design doc ILLUSTRATES scores
   * (e.g. /products 0.96, /product/:id 0.94, /search 0.71) but fixes NO threshold. Owner-set per
   * route; this field carries a conservative default ({@link CUTOVER_BAR_DEFAULT}) until Governance
   * decides. Routed to AUDIT-TODO-QUESTIONS.md Section E.
   */
  minContentParity: number;
  /** Optional latency gate (warm ≤ origin). */
  maxLatencyVsOrigin?: number;
  /** Bind-before-promote for data-backed routes (R3). */
  requireBoundDataSource: boolean;
}

/**
 * A conservative DEFAULT cut-over bar (R2). The doc fixes no number, so this is a deliberately high
 * floor: a route must be very close to the origin before it is even eligible, and the owner still
 * drives the actual promotion (NFR-004). `requireBoundDataSource` defaults OFF so a purely static
 * route can clear without a §35 binding, but the owner SHOULD turn it on for data-backed routes (R3).
 * TODO(R2/R3): supersede with the Governance-decided default.
 */
export const CUTOVER_BAR_DEFAULT: CutoverBar = {
  minContentParity: 0.95,
  requireBoundDataSource: false,
};

// ---------------------------------------------------------------------------
// ParityScorer (FR-010, FR-013)
// ---------------------------------------------------------------------------

/**
 * Diffs a shadow render against the live origin response for the same route; produces a per-route
 * score (content diff + coverage + warm latency vs origin). Runs continuously, not one-shot
 * (FR-010). A MUTATION route is NOT scored (never replayed; FR-013) — the implementation refuses it.
 */
export interface ParityScorer {
  score(input: { route: LearnedRoute; render: ShadowRender; origin: OriginSite }): Promise<ParityScore>;
}
