/**
 * Build-outcome state for the console "filling-in" UX (030, §41, FR-011/FR-017).
 *
 * A route's build state — `live` | `building` | `fell-back` — drives the console's per-route
 * "filling-in" surface (§41 "Other routes preview as skeletons"). A `fell-back` outcome must NOT
 * silently look "done"; the state carries the reason so the UX choice (silent / flagged / journal)
 * is downstream of a contract that already records it.
 *
 * Grounding: §41 (skeletons → resolve), FR-011, FR-017.
 */

import type { BuildOutcome } from './contracts.js';

/** A route's current build state for the console (FR-011/FR-017). */
export interface RouteBuildState {
  route: string;
  outcome: BuildOutcome;
}

/** Is the route live (built & cached)? */
export function isLive(outcome: BuildOutcome): boolean {
  return outcome.state === 'live';
}

/** Did the route fall back (heal-budget exhausted / ungroundable) — must be surfaced, not silent. */
export function didFallBack(outcome: BuildOutcome): boolean {
  return outcome.state === 'fell-back';
}

/** A coarse, console-facing label for the route's build state. */
export function stateLabel(outcome: BuildOutcome): 'live' | 'building' | 'fell-back' {
  return outcome.state;
}

/**
 * TODO(NEEDS-CLARIFICATION): partial-failure UX — silent vs flagged vs
 *   journal for a `fell-back` route. The BuildOutcome carries the state regardless, so the UX choice
 *   is downstream of this contract. Routed to Governance.
 */
