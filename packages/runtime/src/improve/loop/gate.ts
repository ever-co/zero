/**
 * @ever-zero/runtime · improve/loop — EvalGate.evaluate(): the four-eval bar that admits/blocks a proposal.
 *
 * Every production-affecting proposal MUST clear an eval bar before it may land (FR-022/023, §76.4).
 * This is the SAME four-eval shape `@ever-zero/plugin-self-building`'s `gateProposal` enforces for route
 * SHAPE (golden-snapshot + faithfulness + policy + an ADVISORY-only LLM judge) — re-stated here for
 * the DELIVERY proposal shape because the runtime cannot depend on the plugin (the dependency runs
 * plugin → runtime, not the reverse; NFR-010 also forbids reaching the hosted platform). The CLI/e2e
 * layer (which DOES depend on the plugin) can additionally bridge a `RouteProposal` to the plugin's
 * `gateProposal`; this gate covers the delivery-tuning proposals the loop's Reviewer emits.
 *
 * THE BAR (block on ANY regression — a regression blocks the PR, NOT users, FR-023):
 *   - GOLDEN-SNAPSHOT NON-REGRESSION: no scenario's proposed `after` score may drop below its
 *     observed `before` score (beyond a tiny epsilon). A delivery change must not make any golden
 *     scenario worse. The per-scenario diff is reported (`goldenSnapshotDiff`).
 *   - FAITHFULNESS: an injected, possibly-fallible faithfulness seam (default: the proposal's own
 *     after-vs-before, creds-free). A regression below the bar blocks.
 *   - POLICY/SAFETY: an injected policy seam (default: pass — the delivery surface is config, not
 *     rendered markup). A policy regression blocks.
 *   - LLM JUDGE: ADVISORY ONLY (FR-022). It is attached to the result for the human but is NEVER the
 *     sole reason to pass or block — the deterministic golden/faithfulness/policy checks decide.
 *
 * FAIL-CLOSED: if a seam THROWS, the gate treats that dimension as REGRESSED and BLOCKS (an
 * unscoreable proposal never lands) — it never lets an error become an admitted change, and never
 * crashes the offline pass. Creds-free + deterministic with the default seams (golden-snapshot friendly).
 */

import type {
  EvalGate,
  EvalGateResult,
  EvalScore,
  ImprovementProposal,
} from './contracts.js';

/** The epsilon below which a score drop is treated as noise, not a golden regression. */
export const GOLDEN_REGRESSION_EPSILON = 1e-9;
/** The default faithfulness bar a proposal must hold (operator-overridable). */
export const DEFAULT_FAITHFULNESS_BAR = 0.8;

/** A faithfulness verdict for a proposal: the resolved score + whether it regressed below the bar. */
export interface FaithfulnessVerdict {
  score: number;
  regressed: boolean;
}

/** The faithfulness scorer seam (017-eval-harnesses analog). Default: after-vs-before, creds-free. */
export interface FaithfulnessSeam {
  judge(proposal: ImprovementProposal, bar: number): Promise<FaithfulnessVerdict> | FaithfulnessVerdict;
}

/** The policy/safety gate seam (016-policy-gate analog). Default: pass (delivery config, not markup). */
export interface PolicySeam {
  check(proposal: ImprovementProposal): Promise<boolean> | boolean; // true ⇒ pass
}

/** The ADVISORY LLM judge seam (FR-022) — attached to the result, NEVER the sole gate. */
export interface AdvisoryJudgeSeam {
  advise(proposal: ImprovementProposal): Promise<{ verdict: string; confidence: number }>;
}

/**
 * The default, creds-free faithfulness seam: the proposal's OWN justification. The minimum proposed
 * `after` score must not fall below the minimum observed `before` score (beyond epsilon). No model.
 */
export const DEFAULT_FAITHFULNESS_SEAM: FaithfulnessSeam = {
  judge(proposal, bar) {
    const before = minScore(proposal.justification.before);
    const after = minScore(proposal.justification.after);
    // Regressed when the proposal LOWERS the floor below `before` OR the after-floor is under the bar
    // while it dropped (a block action holds the score and is not a faithfulness regression).
    const dropped = after < before - GOLDEN_REGRESSION_EPSILON;
    const regressed = dropped && after < bar;
    return { score: after, regressed };
  },
};

/** The default policy seam: PASS. The delivery write-set is config/instructions, not rendered markup. */
export const DEFAULT_POLICY_SEAM: PolicySeam = { check: () => true };

/** The smallest score in a set (1 when empty — an empty golden set cannot regress). */
function minScore(scores: readonly EvalScore[]): number {
  if (scores.length === 0) return 1;
  return scores.reduce((m, s) => Math.min(m, s.score), Number.POSITIVE_INFINITY);
}

/**
 * Diff the proposed `after` scores against the observed `before` scores per scenario → the golden
 * snapshot diff + whether ANY scenario regressed (an after below its before beyond epsilon). Pairs by
 * scenario suffix-insensitively (we pair the i-th before with the i-th after when names differ only by
 * the "(observed)"/"(proposed)" tag the Reviewer stamps); falls back to index pairing.
 */
export function goldenDiff(
  before: readonly EvalScore[],
  after: readonly EvalScore[],
): { diff: EvalScore[]; regressed: boolean } {
  const diff: EvalScore[] = [];
  let regressed = false;
  const n = Math.max(before.length, after.length);
  for (let i = 0; i < n; i++) {
    const b = before[i];
    const a = after[i];
    if (b && a) {
      // Report the AFTER score with the BEFORE as its baseline (the gate reviewer reads the delta).
      diff.push({ scenario: a.scenario, score: a.score, baseline: b.score });
      if (a.score < b.score - GOLDEN_REGRESSION_EPSILON) regressed = true;
    } else if (a) {
      diff.push({ scenario: a.scenario, score: a.score });
    }
  }
  return { diff, regressed };
}

export interface DeliveryEvalGateDeps {
  /** the faithfulness scorer (default {@link DEFAULT_FAITHFULNESS_SEAM} — creds-free). */
  faithfulness?: FaithfulnessSeam;
  /** the policy/safety gate (default {@link DEFAULT_POLICY_SEAM} — pass). */
  policy?: PolicySeam;
  /** the ADVISORY LLM judge (optional; attached but never sole, FR-022). */
  advisory?: AdvisoryJudgeSeam;
  /** the faithfulness bar (default {@link DEFAULT_FAITHFULNESS_BAR}; operator-set, FR-027/D9). */
  faithfulnessBar?: number;
}

/**
 * The delivery-proposal EvalGate (FR-022/023). `evaluate` runs the golden-snapshot non-regression
 * check + the faithfulness + policy seams and BLOCKS on any regression; the LLM judge, if wired, is
 * attached as ADVICE only. Fail-closed: a throwing seam blocks. Creds-free with the default seams.
 */
export class DeliveryEvalGate implements EvalGate {
  private readonly faithfulness: FaithfulnessSeam;
  private readonly policy: PolicySeam;
  private readonly advisory: AdvisoryJudgeSeam | undefined;
  private readonly bar: number;
  constructor(deps: DeliveryEvalGateDeps = {}) {
    this.faithfulness = deps.faithfulness ?? DEFAULT_FAITHFULNESS_SEAM;
    this.policy = deps.policy ?? DEFAULT_POLICY_SEAM;
    this.advisory = deps.advisory;
    this.bar = deps.faithfulnessBar ?? DEFAULT_FAITHFULNESS_BAR;
  }

  async evaluate(proposal: ImprovementProposal): Promise<EvalGateResult> {
    // GOLDEN: no proposed scenario may drop below its observed baseline.
    const { diff, regressed: goldenRegressed } = goldenDiff(
      proposal.justification.before,
      proposal.justification.after,
    );

    // FAITHFULNESS (fail-closed): a throwing judge is a regression.
    let faithfulnessRegressed: boolean;
    try {
      faithfulnessRegressed = (await this.faithfulness.judge(proposal, this.bar)).regressed;
    } catch {
      faithfulnessRegressed = true;
    }

    // POLICY (fail-closed): a throwing / failing policy is a regression.
    let policyRegressed: boolean;
    try {
      policyRegressed = !(await this.policy.check(proposal));
    } catch {
      policyRegressed = true;
    }

    // LLM JUDGE — advisory only (FR-022). A throw is swallowed (advice is never load-bearing).
    let llmJudgeAdvisory: { verdict: string; confidence: number } | undefined;
    if (this.advisory) {
      try {
        llmJudgeAdvisory = await this.advisory.advise(proposal);
      } catch {
        llmJudgeAdvisory = undefined;
      }
    }

    // BLOCK on ANY deterministic regression — the advisory judge cannot rescue or sink it (FR-022/023).
    const result: 'pass' | 'block' =
      goldenRegressed || faithfulnessRegressed || policyRegressed ? 'block' : 'pass';

    return {
      goldenSnapshotDiff: diff,
      faithfulnessRegressed,
      policyRegressed,
      ...(llmJudgeAdvisory !== undefined ? { llmJudgeAdvisory } : {}),
      result,
    };
  }
}
