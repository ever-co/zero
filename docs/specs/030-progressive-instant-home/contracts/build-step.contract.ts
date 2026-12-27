/**
 * Contract: the per-route build step — idempotent, single-flighted, built through the request tiers.
 *
 * Feature 030-progressive-instant-home. A background route is built EXACTLY as a foreground request:
 * through the ordinary request/render tiers (cache-first, §8) + the §9.3 self-healing compile loop
 * where Tier-3 is reached. The "background" part is scheduling only — there is no second renderer
 * (FR-010, D5). Each build is idempotent per its §8/§10 cache key (FR-014), and the background tail and
 * any concurrent on-demand request single-flight on that key so the same route is never double-built
 * (FR-015, §8.1 stream-and-fill).
 *
 * This file is the design contract; the implementation lives in
 * packages/runtime/src/background-tail/build-step.ts. It CALLS the existing tiers + the 029 heal loop;
 * it does not re-implement Tier-3 synthesis.
 *
 * AS-SHIPPED (M0) NAMING NOTE: the implemented single-flight type is `SingleFlightRegistry` (with a
 * concrete impl `BuildSingleFlight` in idempotency.ts), exported from `@ever-zero/runtime`. The original
 * sketch below named it `SingleFlight`; the as-shipped name is `SingleFlightRegistry`. `makeBuildStep`
 * is implemented (not just declared) and is exported from `@ever-zero/runtime`. The `RenderPipeline` +
 * `SingleFlightRegistry` shapes also live in `packages/runtime/src/background-tail/contracts.ts` at M0
 * (interface ownership will move to `@ever-zero/core` later — see plan.md Project Structure).
 */

import type { BuildKey, BuildOutcome, BuildStep } from './background-build';

// ---------------------------------------------------------------------------
// The seam into the existing pipeline (consumed; owned by 003-runtime-lifecycle + 029)
// ---------------------------------------------------------------------------

/** The request/render pipeline a foreground request uses (cache-first tiers, §8). Consumed, not owned. */
export interface RenderPipeline {
  /** Render a route through the four tiers; Tier-3 runs the §9.3 heal loop. Caches at most once. */
  render(args: { route: string; intent: string; key: BuildKey }): Promise<BuildOutcome>;
}

/**
 * Single-flight registry keyed by the §8/§10 cache key — guarantees one build per key (FR-014/15).
 *
 * AS-SHIPPED (M0): exported from `@ever-zero/runtime` as `SingleFlightRegistry`, with a concrete
 * `BuildSingleFlight` implementation. `SingleFlight` (below) is the original sketch name and is kept as
 * a documented alias of the same shape so existing references stay valid.
 */
export interface SingleFlightRegistry {
  /**
   * Run `fn` for `key` exactly once across all concurrent callers (background tail + any on-demand
   * request); concurrent callers for the same key await the SAME in-flight build and share its result
   * (FR-015, §8.1 "streams to the first caller while being written to cache"). A completed key is a
   * no-op cache hit (FR-014).
   */
  run(key: BuildKey, fn: () => Promise<BuildOutcome>): Promise<BuildOutcome>;
}

/** @deprecated original sketch name; the as-shipped type is `SingleFlightRegistry` (identical shape). */
export type SingleFlight = SingleFlightRegistry;

// ---------------------------------------------------------------------------
// Build-step factory (FR-010, FR-014, FR-015)
// ---------------------------------------------------------------------------

/**
 * Build one route/component through the request tiers + the §9.3 heal loop, single-flighted on its
 * cache key. The returned `BuildStep.build()`:
 *   - is idempotent per `key` — a completed key re-run is a no-op cache hit (FR-014);
 *   - single-flights vs. a concurrent on-demand request — exactly one build runs (FR-015);
 *   - on heal-budget exhaustion / ungroundable data, returns `{ state: 'fell-back' }` rather than
 *     shipping broken code or blocking the rest of the tail (FR-011, §9.3);
 *   - produces output recovered to determinism, grounded, and policy-gated EXACTLY as a foreground
 *     render — off-critical-path relaxes nothing (FR-012, Principles 3/5/6).
 *
 * AS-SHIPPED: the returned `BuildStep` also carries the `intent` arg on its (additive, optional)
 * `BuildStep.intent` field, so a durable driver (`LocalDurableDriver`) can persist it and REHYDRATE the
 * build from data after a crash/redeploy via `makeStepRehydrator` (FR-005/FR-020). The rehydrated build
 * is byte-identical to the original (FR-010) and idempotent on the cache key (FR-014), so replay is safe.
 */
export declare function makeBuildStep(args: {
  route: string;
  intent: string;
  key: BuildKey;
  pipeline: RenderPipeline;
  singleFlight: SingleFlightRegistry; // as-shipped name (alias `SingleFlight` retained above)
}): BuildStep;

// ---------------------------------------------------------------------------
// Persistence invariant (FR-013, NFR-004, Principle 1)
// ---------------------------------------------------------------------------

/**
 * A completed build persists to CACHE STATE (the two-layer L1/L2 cache, §8/§10) and to the diffable
 * `.ever/` traffic-demand rollup (§8.1 "Traffic is now Git history"). It MUST NEVER commit generated
 * CODE to the data repo — the repo stays facts-only (Principle 1, §45). This type documents the only
 * two sinks a build step may write to.
 */
export interface BuildSink {
  cache: { write(key: BuildKey, artifact: unknown): void }; // two-layer cache (§8/§10)
  demandRollup: { record(key: BuildKey, outcome: BuildOutcome): void }; // .ever/ data (§8.1)
  // (no `repoCode` sink exists — code is never committed to the data repo, Principle 1)
}
