/**
 * parity-scorer — the migration benchmark's REAL content-parity + latency scorer (015 FR-017 / FR-020
 * / NFR-005 / NFR-007; §24.2 "migration as the benchmark"; migration.contract.ts `ParityScorer`,
 * `ContentParityScore`, `LatencyComparison`, `MigrationEvalResult`). Creds-free + deterministic.
 *
 * §24.2 makes migration Ever Zero's most honest benchmark: route by route, Ever Zero's output is compared to the
 * ORIGINAL framework's output on (a) CONTENT PARITY — does Ever Zero render the same information/facts,
 * measured by content diff + coverage — and (b) LATENCY — the cold first-request render vs the
 * original's SSR, and the warm subsequent request once cached/promoted (Ever Zero should WIN on warm).
 *
 * Before this module `0 eval --migration` ran only file-presence assertions (file-exists / contains /
 * yaml-key) — it could prove the migrated FILES exist but never that a route renders the SAME facts as
 * the original, and never compared latency. This is the load-bearing scorer those assertions lacked.
 *
 * What it scores, faithfully to FR-017:
 *   - CONTENT PARITY (`method: "content-diff+coverage"`, in [0,1]): the original's salient content is
 *     reduced to a multiset of normalized FACT tokens; parity blends COVERAGE (the fraction of the
 *     original's facts the Ever Zero output reproduces — the load-bearing half: a missing fact lowers it)
 *     with a symmetric DIFF agreement (penalizes wholesale divergence / hallucinated extra content).
 *     A byte-faithful render scores 1.0; a render missing one of N facts scores < 1.0.
 *   - LATENCY (`coldVsOriginSsr`, `warmVsOrigin`, smaller-is-better ratios): the COLD first render cost
 *     relative to the original SSR baseline, and the WARM (recomputed-from-cache) cost relative to
 *     origin. Measured locally via an injected clock; the benchmark asserts warm < cold (NFR-007),
 *     never an absolute millisecond figure (which is machine-dependent and non-deterministic).
 *
 * PURE + deterministic: `scoreContentParity` is a function of its two strings only. The latency leg
 * takes an injected `now()` + the two compute thunks, so a test drives it without wall-clock flakiness.
 * Nothing here renders through the runtime (a sibling stream owns that); the caller supplies the Ever Zero
 * output + the captured original — exactly the contract's `score(route, everOutput, originOutput)`.
 */

import type {
  ContentParityScore,
  LatencyComparison,
  MigrationEvalResult,
} from "./migration-eval-types.js";

// ── Content parity (FR-017: content diff + coverage) ──────────────────────────

/**
 * Reduce a rendered output to its multiset of salient FACT tokens — the unit content-parity compares.
 * Markup tags + attributes are stripped (parity is about the INFORMATION a page conveys, not its HTML
 * shape — the projection is recovered to determinism at the content layer, NFR-005), the text is
 * lower-cased, and split into word/number tokens. Returns a frequency map so repeated facts count.
 */
export function factTokens(output: string): Map<string, number> {
  // Drop tags wholesale, then decode the few entities our projection emits, then tokenize the prose.
  const text = output
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .toLowerCase();
  const tokens = text.match(/[a-z0-9][a-z0-9'-]*/g) ?? [];
  const out = new Map<string, number>();
  for (const t of tokens) out.set(t, (out.get(t) ?? 0) + 1);
  return out;
}

/** Total token count across a frequency map (the multiset cardinality). */
function totalCount(freq: Map<string, number>): number {
  let n = 0;
  for (const c of freq.values()) n += c;
  return n;
}

/**
 * COVERAGE ∈ [0,1]: the fraction of the ORIGINAL's fact tokens (by multiplicity) that the Ever Zero output
 * reproduces. This is the load-bearing half of FR-017 parity — "does Ever Zero render the same facts" — so a
 * route that DROPS a fact the original showed scores below 1.0. An empty original is vacuously covered.
 */
export function factCoverage(everOutput: string, originOutput: string): number {
  const origin = factTokens(originOutput);
  const ever = factTokens(everOutput);
  const originTotal = totalCount(origin);
  if (originTotal === 0) return 1; // nothing to cover ⇒ fully covered.
  let covered = 0;
  for (const [tok, need] of origin) {
    const have = ever.get(tok) ?? 0;
    covered += Math.min(need, have);
  }
  return covered / originTotal;
}

/**
 * Symmetric DIFF agreement ∈ [0,1]: the multiset overlap of the two outputs over their combined size
 * (a Jaccard-on-multisets). Unlike coverage it also PENALIZES extra/hallucinated content the original
 * never had, so an Ever Zero render that pads the page with unrelated facts cannot reach 1.0 on diff alone.
 * Two empty outputs agree fully (1.0).
 */
export function diffAgreement(everOutput: string, originOutput: string): number {
  const a = factTokens(everOutput);
  const b = factTokens(originOutput);
  let intersection = 0;
  for (const [tok, ca] of a) {
    const cb = b.get(tok) ?? 0;
    intersection += Math.min(ca, cb);
  }
  const union = totalCount(a) + totalCount(b) - intersection;
  if (union === 0) return 1; // both empty ⇒ identical.
  return intersection / union;
}

/**
 * The §24.2 weighting of coverage vs diff. Coverage dominates (does Ever Zero render the SAME facts is the
 * primary FR-017 question) while the symmetric diff guards against divergence/hallucinated extras. The
 * blend keeps a byte-identical render at exactly 1.0 (both terms are 1.0) and degrades gracefully.
 */
export const PARITY_COVERAGE_WEIGHT = 0.7 as const;

/** Clamp a ratio into [0,1] (defends the score against any pathological input). */
function clamp01(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/**
 * Score a route's CONTENT PARITY: does Ever Zero render the same information/facts as the original
 * (FR-017). Blends coverage (the fraction of the original's facts reproduced) with a symmetric diff
 * agreement. Returns the contract's {@link ContentParityScore} — `method: "content-diff+coverage"`,
 * `score` ∈ [0,1]. PURE + deterministic: a function of the two strings only (NFR-005).
 */
export function scoreContentParity(
  route: string,
  everOutput: string,
  originOutput: string,
): ContentParityScore {
  const coverage = factCoverage(everOutput, originOutput);
  const diff = diffAgreement(everOutput, originOutput);
  const score = clamp01(PARITY_COVERAGE_WEIGHT * coverage + (1 - PARITY_COVERAGE_WEIGHT) * diff);
  return { route, score, method: "content-diff+coverage" };
}

// ── Latency comparison (FR-017 / NFR-007: cold vs origin SSR; warm once cached) ──

/** A captured baseline of the ORIGINAL framework's SSR cost for a route (the parity denominator). */
export interface OriginLatencyBaseline {
  /** the original's SSR cost for the route, in the SAME clock units as the measured renders. */
  readonly ssrMs: number;
}

/** The two render thunks the latency leg times: the COLD first compute and the WARM cached recompute. */
export interface LatencyProbe {
  /** the COLD first-request render (full compute) — timed against the original's SSR. */
  readonly cold: () => unknown;
  /** the WARM subsequent render once cached/promoted (should be cheaper) — timed against origin. */
  readonly warm: () => unknown;
}

/**
 * Compare a route's COLD and WARM render latency against the original's SSR baseline (FR-017 / NFR-007).
 * Both legs are timed with the injected `now()` (defaults to a monotonic clock) so a test drives this
 * deterministically. Returns smaller-is-better ratios; a zero/ën baseline yields 0 (undefined ratio,
 * defended). The benchmark asserts `warmVsOrigin < coldVsOriginSsr` rather than absolute ms (NFR-007).
 */
export function measureLatency(
  route: string,
  probe: LatencyProbe,
  baseline: OriginLatencyBaseline,
  now: () => number = defaultNow,
): LatencyComparison {
  const coldStart = now();
  probe.cold();
  const coldMs = Math.max(0, now() - coldStart);

  const warmStart = now();
  probe.warm();
  const warmMs = Math.max(0, now() - warmStart);

  const ssr = baseline.ssrMs;
  const coldVsOriginSsr = ssr > 0 ? Math.max(0, coldMs / ssr) : 0;
  const warmVsOrigin = ssr > 0 ? Math.max(0, warmMs / ssr) : 0;
  return { route, coldVsOriginSsr, warmVsOrigin };
}

/** A monotonic clock for the latency leg (performance.now when present, else Date.now). */
function defaultNow(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

// ── Per-route corpus roll-up (FR-017 → FR-020 MigrationEvalResult) ────────────

/** One route's parity corpus entry: the Ever Zero output, the captured original, and the SSR baseline. */
export interface ParityCorpusRoute {
  readonly route: string;
  /** the migrated Ever Zero output for the route (recovered to determinism at the content layer). */
  readonly everOutput: string;
  /** the captured ORIGINAL framework output for the route (the golden ground truth). */
  readonly originOutput: string;
  /** the latency probe + baseline; omitted ⇒ this route reports parity only (latency 0/0). */
  readonly latency?: { readonly probe: LatencyProbe; readonly baseline: OriginLatencyBaseline };
}

/**
 * Score a whole parity corpus into the contract's {@link MigrationEvalResult}: one `{ route, parity,
 * latency }` per route (FR-017 → FR-020). Routes without a latency probe report parity + a 0/0 latency
 * (parity-only). PURE over its inputs (the latency clock is injectable for determinism).
 */
export function scoreParityCorpus(
  routes: readonly ParityCorpusRoute[],
  now: () => number = defaultNow,
): MigrationEvalResult {
  return {
    routes: routes.map((r) => ({
      route: r.route,
      parity: scoreContentParity(r.route, r.everOutput, r.originOutput),
      latency: r.latency
        ? measureLatency(r.route, r.latency.probe, r.latency.baseline, now)
        : { route: r.route, coldVsOriginSsr: 0, warmVsOrigin: 0 },
    })),
  };
}

/** The conservative DEFAULT per-route parity bar (the doc fixes no number; owner-set — see contract). */
export const MIGRATION_PARITY_BAR_DEFAULT = 0.95 as const;

/**
 * Does every route in a result clear `bar` on content parity? The benchmark's pass/fail roll-up
 * (FR-017 / FR-008): a route below the bar must NOT be cut over (its original stays authoritative,
 * NFR-006). Advisory by default — the owner drives promotion (NFR-004/NFR-008).
 */
export function parityCorpusPasses(
  result: MigrationEvalResult,
  bar: number = MIGRATION_PARITY_BAR_DEFAULT,
): boolean {
  return result.routes.every((r) => r.parity.score >= bar);
}
