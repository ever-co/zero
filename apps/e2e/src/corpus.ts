/**
 * @ever-zero/e2e — the corpus pass-rate release gate (FR-015/016).
 *
 * Rolls a corpus of {@link TrajectoryResult}s into a {@link CorpusPassRate}. The gate blocks the
 * CLI/console RELEASE (never end users) when the pass-rate falls below the ratified threshold
 * (default 0.90 — §76.1 worked example, resolving the contract's `[NEEDS CLARIFICATION]`).
 *
 * Per-case trajectory non-determinism is tolerated BY DESIGN here: pass/fail is defined against the
 * aggregate pass-rate, not an exact-match trajectory (plan C2).
 */

import {
  CorpusPassRate,
  DEFAULT_CORPUS_THRESHOLD,
  type TrajectoryResult,
} from "./schemas.js";

/** What a failing corpus gate blocks. Today the only ratified blocker is the CLI/console release. */
export type CorpusBlock = CorpusPassRate["blocks"];

/** Optional knobs for {@link corpusPassRate}; every field defaults to the current §76.1 behavior. */
export interface CorpusGateOptions {
  /**
   * The pass-rate threshold the gate enforces (default {@link DEFAULT_CORPUS_THRESHOLD} = 0.90).
   * `gatePass = rate >= threshold`. Accepting it here mirrors the positional `threshold` arg of the
   * legacy two-arg call; both forms remain supported.
   */
  readonly threshold?: number;
  /**
   * Predicate deciding whether a single result counts as a PASS (default: `r.pass`). Lets a caller
   * gate on a stricter/looser definition (e.g. budget-only, or render-only) without re-rolling the
   * corpus by hand — the rate, gate, and block are all derived from this. Defaults to the
   * PASS_REQUIRES_BOTH verdict so existing callers are unaffected.
   */
  readonly isPass?: (result: TrajectoryResult) => boolean;
}

/**
 * Validate the threshold is a finite number in `[0, 1]` BEFORE any division, with a message that
 * names the offending value — fail loud at the boundary rather than producing a NaN gate or relying
 * on the schema parse alone (the schema also enforces this, this is the early, specific guard).
 */
function assertThreshold(threshold: number): void {
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new RangeError(
      `corpus threshold must be a finite number in [0, 1] (got ${JSON.stringify(threshold)}).`,
    );
  }
}

/**
 * Compute the corpus pass-rate gate. `gatePass = rate >= threshold`; when it fails, `blocks` is
 * `"cli-console-release"` (the release, not users — FR-015/016).
 *
 * Backward-compatible overloads: the historical `corpusPassRate(results, threshold?)` positional
 * form is preserved; passing an options object instead unlocks a custom pass predicate. An empty
 * corpus throws (the gate is undefined with zero results) and an out-of-range threshold throws
 * before any rate is computed.
 */
export function corpusPassRate(
  results: TrajectoryResult[],
  thresholdOrOptions: number | CorpusGateOptions = DEFAULT_CORPUS_THRESHOLD,
): CorpusPassRate {
  const options: CorpusGateOptions =
    typeof thresholdOrOptions === "number"
      ? { threshold: thresholdOrOptions }
      : thresholdOrOptions;
  const threshold = options.threshold ?? DEFAULT_CORPUS_THRESHOLD;
  const isPass = options.isPass ?? ((r: TrajectoryResult) => r.pass);

  const total = results.length;
  if (total === 0) {
    throw new Error(
      "corpus pass-rate requires at least one trajectory result (the gate is undefined for an empty corpus).",
    );
  }
  assertThreshold(threshold);

  const passed = results.reduce((n, r) => (isPass(r) ? n + 1 : n), 0);
  const rate = passed / total;
  const gatePass = rate >= threshold;

  // Validate through the Zod schema so an out-of-range threshold/rate is caught at the boundary.
  return CorpusPassRate.parse({
    total,
    passed,
    rate,
    threshold,
    gatePass,
    blocks: gatePass ? null : "cli-console-release",
  });
}
