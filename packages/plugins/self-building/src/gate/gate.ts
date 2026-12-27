/**
 * @ever-zero/plugin-self-building — gate: per-proposal immutable preview + eval scores → admit/reject.
 *
 * Every proposed route MUST be rendered into its OWN immutable preview (one URL per proposal,
 * §76.3/§62; FR-008) and eval-scored on faithfulness + policy + a11y + link integrity
 * (synthesis-gate.policy.md §2; FR-009). It is REJECTED if it regresses any gated eval or fails to
 * render cleanly. Route CREATION is held to a STRICTER faithfulness bar (FR-011, see autonomy.ts).
 *
 * A proposal whose faithfulness sits just under the bar does NOT ship as a thin page — it DEGRADES
 * to a logged content gap (FR-017, spec edge case). The preview machinery (§62) and the eval
 * harness (017) are CONSUMED seams, not re-implemented here (CON-001).
 *
 * Fail-CLOSED hardening: the preview renderer and the eval harness are INJECTED, possibly-fallible
 * seams. If the preview fails to render (throws / returns no URL) or the scorer throws, the gate
 * REJECTS the proposal (an unrenderable/unscoreable proposal "fails to render cleanly", FR-009) and
 * surfaces the failure reason — it never lets an error become an admitted page, and never crashes the
 * offline pass (NFR-006).
 */

import type { SelfBuildingConfig } from '../config.js';
import type {
  EvalHarness,
  GateResult,
  PreviewRenderer,
  ProposalEvals,
  RouteProposal,
  ShapeDimension,
} from '../contracts.js';
import { DEFAULT_GAP_EXEMPLARS, gapExemplarsFromCluster } from '../synthesis/propose.js';
import { faithfulnessBarFor, reviewModeFor } from './autonomy.js';
import type { DeterministicGate, DeterministicGateVerdict } from './deterministic-gate.js';

export interface GateDeps {
  preview: PreviewRenderer;
  evals: EvalHarness;
  config: SelfBuildingConfig;
  /**
   * How many exemplars a degraded gap carries. Default {@link DEFAULT_GAP_EXEMPLARS} (5). OPTIONAL
   * with the prior hard-coded default so existing callers are unaffected.
   */
  maxGapExemplars?: number;
  /**
   * The DETERMINISTIC a11y + policy hard gate (R4; FR-005, NFR-009). OPTIONAL — purely additive:
   *   - ABSENT  ⇒ the prior behaviour (the LLM judge's `policy`/`a11y` fields gate the decision).
   *   - PRESENT ⇒ the deterministic verdict is the BINDING policy/a11y decision (binary, "never a
   *     score") and the model judge's `policy`/`a11y` become ADVISORY (R5, FR-006): they are still
   *     reported on `GateResult.evals` for trends but can NEVER flip the admit/reject boolean. The
   *     gate then admits iff `deterministic.policy && deterministic.a11y && faithfulness>=bar &&
   *     judge.linkIntegrity==pass` — a judge can no longer pass an inaccessible page nor fail an
   *     accessible one (`GATE_BEATS_JUDGE`).
   */
  deterministicGate?: DeterministicGate;
}

/** A failing eval set — every gated dimension at its floor/fail (used when the preview/scorer fails). */
function failingEvals(): ProposalEvals {
  return { faithfulness: 0, policy: 'fail', a11y: 'fail', linkIntegrity: 'fail' };
}

/**
 * Do the four gated evals all pass at/above their bars? (the policy.md §2 eval bar.)
 *
 * When a DETERMINISTIC a11y/policy verdict is supplied (R4), it OVERRIDES the judge's `policy`/`a11y`
 * for the decision (binary, beats judge — `GATE_BEATS_JUDGE`); the judge's `policy`/`a11y` are then
 * advisory and ignored here. Faithfulness + linkIntegrity always come from the eval set (faithfulness
 * IS a gated dimension — correct, R5 keeps it gating).
 */
function clearsEvalBar(
  evals: ProposalEvals,
  faithfulnessBar: number,
  deterministic?: DeterministicGateVerdict,
): boolean {
  const policyPass = deterministic ? deterministic.policy.pass : evals.policy === 'pass';
  const a11yPass = deterministic ? deterministic.a11y.pass : evals.a11y === 'pass';
  return (
    Number.isFinite(evals.faithfulness) &&
    evals.faithfulness >= faithfulnessBar &&
    policyPass &&
    a11yPass &&
    evals.linkIntegrity === 'pass'
  );
}

/** Render the proposal's immutable preview, treating a throw / empty URL as an unrenderable preview. */
async function safeRender(
  preview: PreviewRenderer,
  proposal: RouteProposal,
): Promise<{ url: string; ok: boolean }> {
  try {
    const url = await preview.render(proposal);
    return typeof url === 'string' && url.length > 0 ? { url, ok: true } : { url: '', ok: false };
  } catch {
    return { url: '', ok: false };
  }
}

/** Score the rendered preview, treating a throw as an unscoreable proposal (fail-closed). */
async function safeScore(
  evals: EvalHarness,
  proposal: RouteProposal,
  previewUrl: string,
): Promise<{ evals: ProposalEvals; ok: boolean }> {
  try {
    const scored = await evals.scoreProposal(proposal, previewUrl);
    return { evals: scored, ok: true };
  } catch {
    return { evals: failingEvals(), ok: false };
  }
}

/**
 * Run the DETERMINISTIC a11y/policy gate over the rendered preview (R4). A throw is treated as a
 * fail-closed verdict (an unverifiable preview cannot be certified accessible/safe), so the gate never
 * admits a page it could not deterministically check.
 */
async function safeDeterministic(
  gate: DeterministicGate,
  proposal: RouteProposal,
  previewUrl: string,
): Promise<DeterministicGateVerdict> {
  try {
    return await gate.evaluate(proposal, previewUrl);
  } catch {
    const fail = { pass: false, violations: ['deterministic-gate: threw (fail-closed)'] } as const;
    return { a11y: fail, policy: fail };
  }
}

/**
 * Gate a proposal on a given shape dimension (default `route-set` — route CREATION). Renders the
 * immutable preview, scores it, and admits/rejects against the dimension's faithfulness bar. On a
 * reject driven by below-bar faithfulness, attaches the content gap the demand degrades to (FR-017).
 *
 * @param proposal  the candidate route to gate
 * @param deps      the preview + eval seams, the resolved policy, and an optional exemplar cap
 * @param dimension the shape dimension being gated (default `route-set`, the strictest, FR-011)
 */
export async function gateProposal(
  proposal: RouteProposal,
  deps: GateDeps,
  dimension: ShapeDimension = 'route-set',
): Promise<GateResult> {
  const rendered = await safeRender(deps.preview, proposal);
  // An unrenderable proposal is scored as a full failure (never admitted, never ships, FR-009).
  const scored = rendered.ok
    ? await safeScore(deps.evals, proposal, rendered.url)
    : { evals: failingEvals(), ok: false };

  // The DETERMINISTIC a11y/policy hard gate (R4) — only when injected + the preview rendered. When
  // present it is the BINDING policy/a11y decision and the judge's policy/a11y go advisory (R5).
  const deterministic: DeterministicGateVerdict | undefined =
    deps.deterministicGate && rendered.ok
      ? await safeDeterministic(deps.deterministicGate, proposal, rendered.url)
      : undefined;

  const evals = scored.evals;
  const bar = faithfulnessBarFor(dimension, deps.config);
  const admit = rendered.ok && scored.ok && clearsEvalBar(evals, bar, deterministic);

  const result: GateResult = {
    proposal,
    previewUrl: rendered.url,
    evals,
    decision: admit ? 'admit' : 'reject',
    reviewMode: admit ? reviewModeFor(dimension, evals, deps.config) : 'reviewed-pr',
  };

  // Surface the deterministic verdict for trends/auditing when it was run (advisory record on the
  // result; the admit/reject above already consumed it as the BINDING a11y/policy decision).
  if (deterministic) {
    result.deterministic = deterministic;
    // The judge's policy/a11y are now ADVISORY (R5): record them distinctly so a reviewer can see the
    // model's opinion without it ever having gated the decision.
    result.advisory = {
      judgePolicy: evals.policy,
      judgeA11y: evals.a11y,
      judgeFaithfulness: evals.faithfulness,
    };
  }

  // A reject because the data is thin (faithfulness under the bar) degrades to a content gap —
  // never a shipped thin page; the underlying demand stays observable (FR-017).
  if (!admit && evals.faithfulness < bar) {
    result.degradedTo = {
      intent: proposal.intent,
      demand: proposal.sourceCluster.weight,
      reason: 'below-faithfulness-floor',
      exemplars: gapExemplarsFromCluster(
        proposal.sourceCluster,
        deps.maxGapExemplars ?? DEFAULT_GAP_EXEMPLARS,
      ),
    };
  }

  return result;
}
