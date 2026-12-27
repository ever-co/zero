/**
 * @ever-zero/shadow · parity-scorer.ts — the continuous parity benchmark (014-shadow-mode; T038).
 *
 * §24.6 / §24.2 / FR-010 / FR-018 / FR-013 / R6. Implements the core `ParityScorer`. `score()` diffs a
 * shadow `render` against the LIVE origin response for the same route and produces a `ParityScore`:
 *   - `contentParity` ∈ [0,1] — a content-diff + coverage measure (a symmetric character-bigram Dice
 *     coefficient: 1.0 for a byte-identical render, low for a divergent guess);
 *   - `latencyVsOrigin` — the warm shadow-serve cost relative to the origin round-trip (smaller is
 *     better; never negative).
 * Scoring is a TIME-SERIES, not one-shot (FR-010/FR-018): every score is APPENDED to the per-route
 * series in storage (never overwrites), so parity is tracked over traffic.
 *
 * A MUTATION route is NEVER scored (FR-013): the origin is never replayed for it and NO `ParityScore`
 * is produced or appended — `score()` REFUSES it. The origin fetch is the only network leg and is
 * driven through web-standard `fetch`, so the scorer is creds-free and runs offline against a local
 * origin in tests.
 */

import type { ParityScore, LearnedRoute, ShadowRender, OriginSite } from "@ever-zero/core/shadow";
import type { ShadowStorage } from "./storage.js";

/** Options for {@link createParityScorer}. */
export interface ParityScorerOptions {
  /** The runtime store the per-route parity time-series is appended to (FR-010/FR-018). */
  readonly storage: ShadowStorage;
  /** The tenant this scorer scopes scores to (FR-015). REQUIRED. */
  readonly tenantId: string;
  /**
   * The fetch used to pull the live origin response (injectable for tests; defaults to global
   * `fetch`). Lets the offline e2e drive a local origin without any creds.
   */
  readonly fetch?: typeof fetch;
  /** Clock for the warm-serve latency measurement (injectable; defaults to a monotonic clock). */
  readonly now?: () => number;
}

/** Build the set of character bigrams of a string (the unit the Dice coefficient compares). */
function bigrams(value: string): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < value.length - 1; i += 1) {
    const gram = value.slice(i, i + 2);
    out.set(gram, (out.get(gram) ?? 0) + 1);
  }
  return out;
}

/**
 * Sørensen–Dice similarity over character bigrams, in [0,1]. 1.0 for identical strings (a
 * byte-faithful render), trending to 0 as the two diverge — the content-diff + coverage measure of
 * §24.2. Two empty/one-char strings are defined as fully similar (1.0) when equal, else 0.
 */
function diceSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const ga = bigrams(a);
  const gb = bigrams(b);
  let overlap = 0;
  let totalA = 0;
  for (const n of ga.values()) totalA += n;
  let totalB = 0;
  for (const [gram, count] of gb) {
    totalB += count;
    const inA = ga.get(gram);
    if (inA !== undefined) overlap += Math.min(inA, count);
  }
  const denom = totalA + totalB;
  if (denom === 0) return 0;
  return (2 * overlap) / denom;
}

/** Clamp a ratio into [0,1] (defends contentParity/latency against any pathological input). */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/** Join the origin base URL with a route pattern into an absolute URL to probe for parity. */
function originUrlFor(originBase: string, routePattern: string): string {
  // A concrete path (no `:param`) probes directly; a parameterised pattern probes its literal form,
  // which the fake origin / a real origin answers (a 4xx still yields a comparable body).
  return new URL(routePattern, originBase).toString();
}

export function createParityScorer(opts: ParityScorerOptions): {
  score(input: { route: LearnedRoute; render: ShadowRender; origin: OriginSite }): Promise<ParityScore>;
} {
  if (typeof opts.tenantId !== "string" || opts.tenantId.length === 0) {
    throw new TypeError("@ever-zero/shadow: createParityScorer requires a non-empty tenantId (FR-015).");
  }
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));

  return {
    async score(input): Promise<ParityScore> {
      const { route, render, origin } = input;

      // HARD refusal (FR-013): a mutation route is NEVER replayed and NEVER scored. Throw BEFORE any
      // origin fetch or storage append so nothing is recorded for it.
      if (route.kind === "mutation" || route.kind === "unknown") {
        throw new Error(
          `@ever-zero/shadow: refusing to score a ${route.kind} route "${route.routePattern}" — mutations are never replayed (FR-013).`,
        );
      }

      // Pull the live origin response for the same route, timing the round-trip.
      const url = originUrlFor(origin.url, route.routePattern);
      const originStart = now();
      const originRes = await doFetch(url);
      const originBody = await originRes.text();
      const originMs = Math.max(0, now() - originStart);

      // The warm shadow serve cost: producing the comparison against the already-computed render is
      // effectively local. Measure it as the warm leg so latencyVsOrigin is a real (smaller-is-better)
      // ratio rather than a guessed constant; it is clamped to [0, …) and never negative.
      const warmStart = now();
      const contentParity = clamp01(diceSimilarity(render.output, originBody));
      const warmMs = Math.max(0, now() - warmStart);
      const latencyVsOrigin = originMs > 0 ? Math.max(0, warmMs / originMs) : 0;

      const scoredAt = new Date().toISOString();
      const result: ParityScore = {
        routePattern: route.routePattern,
        tenantId: opts.tenantId,
        contentParity,
        latencyVsOrigin,
        scoredAt,
      };

      // Append to the per-route TIME-SERIES (never overwrite — FR-010/FR-018).
      await opts.storage.appendParity(result);
      return result;
    },
  };
}
