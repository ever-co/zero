/**
 * @ever-zero/core · shadow/cutover.ts — the cut-over (promotion) contracts (014-shadow-mode §24.6/§71.3).
 *
 * `Cutover` (the route-by-route flip from shadow to Ever Zero-served-in-front-of-origin, with the origin
 * kept as fallback) and the `CutoverController` interface (`isEligible` / `promote` / `demote` /
 * `onOriginUnavailable`). `originFallback: true` and `reversible: true` are LITERAL invariants: the
 * origin is ALWAYS retained as fallback (FR-012) and a cut-over is ALWAYS reversible (NFR-004); a
 * `false` assignment fails `tsc` (proven by the T010 `@ts-expect-error` fixture).
 *
 * PURE TYPES ONLY — NO vendor dependency, NO `zod` value import (the @ever-zero/core vendor-free invariant,
 * D4s / FR-016 / Constitution Principle 8). The `zCutover` Zod sketch lives in `@ever-zero/shadow`.
 */

import type { LearnedRoute } from "./learn.js";
import type { ParityScore, CutoverBar } from "./parity.js";

// ---------------------------------------------------------------------------
// Cutover (FR-011, FR-012, NFR-004)
// ---------------------------------------------------------------------------

/**
 * The route-by-route flip from shadow to Ever Zero-served-in-front-of-origin, origin kept as fallback
 * (FR-011, FR-012; §71.3). Promotion REQUIRES the route to be `eligible`. After cut-over the route
 * MUST remain addressable/crawlable at the same URL (NFR-006). Reversible by construction (NFR-004).
 */
export interface Cutover {
  routePattern: string;
  tenantId: string;
  promotedAt: string;
  /** Owner identity — an explicit action (0 shadow promote). */
  promotedBy: string;
  /** Invariant: origin retained as fallback (FR-012). */
  originFallback: true;
  /** Invariant: can flip back; reversible (NFR-004). */
  reversible: true;
}

// ---------------------------------------------------------------------------
// CutoverController (FR-011, FR-012, FR-013, NFR-004, NFR-006, R4)
// ---------------------------------------------------------------------------

/**
 * Drives route promotion/demotion and the origin-down fallback.
 */
export interface CutoverController {
  /** A route is eligible only when its latest score meets the bar AND (if required) is bound (R2/R3). */
  isEligible(route: LearnedRoute, latest: ParityScore, bar: CutoverBar): boolean;
  /**
   * Owner-driven promotion (0 shadow promote). REQUIRES isEligible. Retains origin as fallback
   * (FR-012). Never promotes a mutation/unknown route (FR-013). Reversible (NFR-004). Preserves the
   * origin URL (NFR-006). REJECTS a below-bar or mutation route.
   */
  promote(routePattern: string, by: string): Promise<Cutover>;
  /** Reverse a cut-over; the route returns to being served by the origin (NFR-004). */
  demote(routePattern: string): Promise<void>;
  /**
   * Fallback policy when a cut-over route's origin fallback is itself unreachable.
   * TODO(R4 — spec Clarification 3): not specified in the doc — DEFAULT here is serve-last-good-
   * render with provenance. Routed to AUDIT-TODO-QUESTIONS.md Section E.
   */
  onOriginUnavailable(routePattern: string): Promise<Response>;
}
