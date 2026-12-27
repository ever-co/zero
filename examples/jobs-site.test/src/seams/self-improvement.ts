/**
 * Self-improvement seam — the §14 distil-to-Tier-2 loop, as an INJECTABLE FAKE that mirrors the real
 * 013-self-improvement contract. CON-001: NOT a parallel path — swapped for the real loop behind a
 * flag (T031) once it lands. It distils the repeated job-card shape into a Tier-2
 * DistilledTemplateProposal, gates it on the golden-snapshot evals, and lands it as a REVIEWABLE,
 * REVERSIBLE commit. A .ever/ write-back MUST NOT invalidate content routes (FR-013/014/015, §14,
 * Constitution Principle 10).
 */

import type { DistilledTemplateProposal } from "../contracts.js";

export interface SelfImprovementResult {
  /** the routes baked to Tier-0 this run (driven by the in-repo demand summary, §8.1). */
  prebaked: string[];
  /** the distilled Tier-2 template proposal (eval-gated, revertible). */
  distilled: DistilledTemplateProposal;
  /** the reviewable, revertible commit the proposal lands as. */
  commit: { reviewable: true; revertible: true };
}

export interface SelfImprovementSeam {
  /**
   * Run the improvement loop given the prebake targets and whether the distilled template passed the
   * golden-snapshot evals. Improvement NEVER touches the determinism/safety layer (Principle 10).
   */
  run(args: {
    prebakeTargets: string[];
    evalsPassed: boolean;
  }): SelfImprovementResult;
}

export function createSelfImprovementFake(): SelfImprovementSeam {
  function run(args: {
    prebakeTargets: string[];
    evalsPassed: boolean;
  }): SelfImprovementResult {
    if (!args.evalsPassed) {
      // Eval gate failed → improvement is NOT trusted; the proposal is not landed (§14, FR-014).
      throw new Error(
        "self-improvement: distilled template failed golden-snapshot evals; proposal not landed",
      );
    }
    const distilled: DistilledTemplateProposal = {
      tier: 2,
      fromShape: "JobCard",
      evalGated: true,
      commit: { reviewable: true, revertible: true },
    };
    return {
      prebaked: args.prebakeTargets,
      distilled,
      commit: { reviewable: true, revertible: true },
    };
  }

  return { run };
}
