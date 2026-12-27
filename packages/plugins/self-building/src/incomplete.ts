/**
 * @ever-zero/plugin-self-building — flag a PARTIALLY-FAILED background-built block as "still generating".
 *
 * Feature 030-progressive-instant-home (partial-fail). When a background-generated route PARTIALLY
 * fails, Ever Zero serves the skeleton + silently retries (the `BuildOutcome` carries that state —
 * background-tail/outcome.ts). This adds an OPTIONAL, framework-
 * configurable "incomplete / still-generating" indicator on the incomplete block (rendered by
 * `@ever-zero/kit-html` as a tiny animated `0` by default). This module owns the OTHER half: FLAGGING the
 * incomplete block as still-generating, so the render kit has something to attach the indicator to.
 *
 * The flag is a single ADDITIVE marker, `_generating: true`, on the block (the SAME field name
 * `@ever-zero/kit-html`'s `UINode` reads — `ir-types.ts`). To keep the dependency direction clean (this
 * plugin does NOT depend on `@ever-zero/kit-html`), it operates on a minimal STRUCTURAL {@link IncompleteBlock}
 * shape it owns here; a kit `UINode` satisfies it, so the marker this sets is exactly the one the kit's
 * renderer surfaces. Pure + creds-free: no model, no network, no filesystem (NFR-006) — it only stamps
 * a marker derived from the build OUTCOME the runtime already records.
 *
 * Grounding: 030 partial-fail (FR-011/FR-017), §41; background-tail `BuildOutcome`. Nothing invented.
 */

import type { BuildOutcome } from '@ever-zero/runtime';

/**
 * The minimal structural shape of a render block this module flags — a superset-compatible subset of
 * `@ever-zero/kit-html`'s `UINode`. Carrying only the fields this concern touches keeps the plugin free of a
 * kit dependency while the marker it sets (`_generating`) is byte-identical to the one the kit reads.
 */
export interface IncompleteBlock {
  /** The block's component name (a kit `UINode` carries this; unused here beyond pass-through). */
  readonly component?: string;
  /** The INCOMPLETE / still-generating marker — what {@link markStillGenerating} sets. */
  readonly _generating?: boolean;
  /** Any other block fields are preserved untouched (a kit `UINode`'s props/children/etc.). */
  readonly [key: string]: unknown;
}

/**
 * Whether a {@link BuildOutcome} represents a PARTIALLY-FAILED / not-yet-complete build whose block
 * should be flagged "still generating" (030 partial-fail): `'building'` (in flight — serving the
 * skeleton, FR-003) or `'fell-back'` (heal-budget exhausted / ungroundable — serving the safe Tier-2
 * or skeleton while it retries, FR-011). A `'live'` (complete) build is NOT still-generating.
 *
 * This is the single source of truth mapping the runtime's recorded build state onto the render-side
 * marker, so the indicator appears EXACTLY when the route is genuinely incomplete (never on a finished
 * route). Total over the union (a `'live'` outcome ⇒ `false`).
 */
export function isStillGenerating(outcome: BuildOutcome): boolean {
  return outcome.state === 'building' || outcome.state === 'fell-back';
}

/**
 * Return a copy of `block` flagged still-generating (`_generating: true`) — the "flag incomplete blocks"
 * half of the partial-fail indicator (030, Decision B). Additive + pure: every other field is preserved
 * untouched; only `_generating` is (re)set. Idempotent (flagging an already-flagged block is a no-op in
 * effect). The render kit (`@ever-zero/kit-html`) then surfaces the optional inert indicator on the flagged
 * block; with the indicator disabled, the marker is simply inert metadata (the prior skeleton-only UX).
 *
 * @param block the render block to flag (a kit `UINode` satisfies {@link IncompleteBlock}).
 */
export function markStillGenerating<T extends IncompleteBlock>(block: T): T & { _generating: true } {
  return { ...block, _generating: true };
}

/**
 * Conditionally flag `block` still-generating BASED ON the route's build outcome (030 partial-fail):
 * mark it when {@link isStillGenerating} holds for `outcome`, else return it UNCHANGED (a completed
 * `'live'` build never carries the marker). The convenience that ties the runtime's recorded build
 * state to the render-side marker in one call, so a caller does not re-derive the predicate.
 *
 * @param block   the render block to (maybe) flag.
 * @param outcome the route's `BuildOutcome` (background-tail) — the recorded build state.
 */
export function markStillGeneratingFor<T extends IncompleteBlock>(
  block: T,
  outcome: BuildOutcome,
): T {
  return isStillGenerating(outcome) ? markStillGenerating(block) : block;
}
