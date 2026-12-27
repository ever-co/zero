/**
 * @ever-zero/runtime · improve/loop — the assembled bounded DRIVE the CLI surfaces consume.
 *
 * Wires the stages into the two opt-in entry points the contract names (FR-013/028/030):
 *   - {@link runReview} (`0 review`) — observe → review/propose ONLY. No gate, no promote, no
 *     production mutation: the output is the delivery-only proposal set + the pre-PR rejections.
 *   - {@link driveLoop} (`0 loop "<goal>"`) — the BOUNDED drive: observe → review → (preview) → gate,
 *     iterated under a budget, stopping on the FIRST of: the eval bar met (a gated-pass proposal that
 *     clears the goal bar) OR a budget ceiling (a TRACED stop, never silent — NFR-004/FR-028). Every
 *     production-affecting change routes propose → preview → gate → promote (FR-030); promote happens
 *     ONLY when the {@link AutonomyPolicy} permits auto-merge for the route (default `human-approved`
 *     ⇒ NEVER — the proposals stay reviewable and production is NOT mutated). The loop NEVER touches
 *     the determinism/safety layer (NFR-002, Principle 10).
 *
 * Creds-free + deterministic with the default seams (the FsObserver over committed data, the
 * DeliveryReviewer's deterministic floor, the DeliveryEvalGate's golden/faithfulness/policy seams,
 * the human-approved AutonomyPolicy). A live model leg enriches the rationale/judge behind the seams.
 */

import { FsObserver } from './observer.js';
import { DeliveryReviewer, type ReviewResult } from './reviewer.js';
import { DeliveryEvalGate } from './gate.js';
import { DefaultAutonomyPolicy } from './autonomy.js';
import { LoopBudgetGuard } from './budget-guard.js';
import type {
  AutonomyPolicy,
  EvalGate,
  EvalGateResult,
  ImprovementProposal,
  LoopSignals,
  Observer,
  Promoter,
  Reviewer,
} from './contracts.js';

/** Why a bounded drive stopped — a TRACED stop, never silent (mirrors the CLI `LoopStop`, NFR-004). */
export type LoopStop = 'eval-bar' | 'budget' | 'tool-calls' | 'file-touch';

/** One gated proposal in a drive result: the proposal + its gate verdict + the auto-merge decision. */
export interface GatedProposal {
  proposal: ImprovementProposal;
  gate: EvalGateResult;
  /** true ⇒ the AutonomyPolicy permitted auto-merge (default policy ⇒ always false). */
  autoMerged: boolean;
  /** the landed commit when auto-merged + promoted, else null (the proposal stays reviewable). */
  landedCommit: string | null;
}

export interface DriveResult {
  goal: string;
  /** the signals the drive observed (read-only). */
  signals: LoopSignals;
  /** the gated proposals the drive produced (each reviewable; promoted only if autonomy allowed). */
  proposals: GatedProposal[];
  /** the bound that ended the run — a TRACED stop (NFR-004). */
  stoppedBy: LoopStop;
  /** how many review→gate iterations ran. */
  iterations: number;
  /** INVARIANT: true iff the drive promoted ANY proposal (default autonomy ⇒ false — no mutation). */
  mutatedProduction: boolean;
}

export interface ReviewDriveResult {
  signals: LoopSignals;
  result: ReviewResult;
}

export interface DriveLoopDeps {
  /** the read-only Observer (default: {@link FsObserver} over `repoRoot`). */
  observer?: Observer;
  /** the delivery-only Reviewer (default: {@link DeliveryReviewer} — creds-free floor). */
  reviewer?: Reviewer;
  /** the four-eval gate (default: {@link DeliveryEvalGate} — golden/faithfulness/policy). */
  gate?: EvalGate;
  /** the graduated-autonomy policy (default: {@link DefaultAutonomyPolicy} — human-approved). */
  autonomy?: AutonomyPolicy;
  /** the optional Promoter — reached ONLY when autonomy permits auto-merge (default: none ⇒ never). */
  promoter?: Promoter;
  /** the budget that bounds the run (the at-runtime ceiling half; the CLI parse refuses uncapped). */
  budget?: { evalBar?: number; maxToolCalls?: number; maxFileTouches?: number };
}

/** A hard safety cap so a drive with only an eval bar (no explicit ceiling) is always finite. */
export const HARD_ITERATION_CAP = 20;

/**
 * `0 review` — observe + review/propose ONLY (FR-022). No gate, no promote, no production mutation.
 * Returns the observed signals + the delivery-only proposal set (and the pre-PR rejections the
 * write-set guard produced). The reviewer writes NOTHING (propose, never push).
 */
export async function runReview(repoRoot: string, deps: DriveLoopDeps = {}): Promise<ReviewDriveResult> {
  const observer = deps.observer ?? new FsObserver(repoRoot);
  const reviewer = deps.reviewer ?? new DeliveryReviewer();
  const signals = await observer.observe();
  // Use the richer pass when the reviewer is the runtime DeliveryReviewer (so rejections surface);
  // any Reviewer implementation still satisfies the contract `review()`.
  const result =
    reviewer instanceof DeliveryReviewer
      ? await reviewer.reviewDetailed(signals)
      : { proposals: await reviewer.review(signals), rejected: [], mutated: false as const };
  return { signals, result };
}

/**
 * `0 loop "<goal>"` — the BOUNDED drive (FR-013/028/030). observe → review → gate, iterated under the
 * budget, stopping on the FIRST of: a gated-pass proposal clears the goal bar (`eval-bar`) OR a budget
 * ceiling (`tool-calls`/`file-touch`/`budget`). Each iteration gates ONE proposal (one tool call → one
 * file touch). A gated-pass proposal is promoted ONLY when the AutonomyPolicy permits auto-merge for
 * its route (default `human-approved` ⇒ never — production is NOT mutated; the proposals stay
 * reviewable). Returns the gated proposals + the TRACED bound that ended it.
 */
export async function driveLoop(
  repoRoot: string,
  goal: string,
  deps: DriveLoopDeps = {},
): Promise<DriveResult> {
  const observer = deps.observer ?? new FsObserver(repoRoot);
  const reviewer = deps.reviewer ?? new DeliveryReviewer();
  const gate = deps.gate ?? new DeliveryEvalGate();
  const autonomy = deps.autonomy ?? new DefaultAutonomyPolicy();
  const budget = new LoopBudgetGuard({
    ...(deps.budget?.maxToolCalls !== undefined ? { maxToolCalls: deps.budget.maxToolCalls } : {}),
    ...(deps.budget?.maxFileTouches !== undefined ? { maxFileTouches: deps.budget.maxFileTouches } : {}),
  });
  const evalBar = deps.budget?.evalBar ?? 0;

  // OBSERVE once: the signals the whole bounded run reasons over (FR-014, read-only).
  const signals = await observer.observe();
  // REVIEW: the candidate delivery-only proposals (the offline floor; never pushed, FR-016).
  const candidates = await reviewer.review(signals);

  const proposals: GatedProposal[] = [];
  let stoppedBy: LoopStop = 'budget';
  let toolCalls = 0;
  let fileTouches = 0;
  let mutatedProduction = false;

  const maxIterations = Math.max(
    1,
    Math.min(
      deps.budget?.maxToolCalls ?? HARD_ITERATION_CAP,
      deps.budget?.maxFileTouches ?? HARD_ITERATION_CAP,
      HARD_ITERATION_CAP,
      // never iterate past the candidate set — there is nothing more to gate.
      Math.max(1, candidates.length),
    ),
  );

  for (let i = 0; i < maxIterations; i++) {
    // CEILING CHECK before this iteration's work — a cap hit is a TRACED stop (NFR-004/FR-028).
    // breachOf only reports the tool-call / file-touch ceilings (the per-client/per-route caps are a
    // serve-time concern), both of which ARE `LoopStop` members.
    const breach = budget.breachOf({ toolCalls, fileTouches });
    if (breach === 'tool-calls' || breach === 'file-touch') {
      stoppedBy = breach;
      break;
    }
    const candidate = candidates[i];
    if (candidate === undefined) {
      // Exhausted the proposal set without clearing the bar — the run is complete (budget-bounded).
      stoppedBy = candidates.length === 0 ? 'eval-bar' : 'budget';
      break;
    }

    // GATE: every production-affecting change routes through the eval gate (FR-030). One gate per
    // iteration = one tool call + one file touch (the proposed delivery target).
    const verdict = await gate.evaluate(candidate);
    toolCalls += 1;
    fileTouches += 1;

    // AUTO-MERGE only if the route earned it (default policy ⇒ never; production is NOT mutated).
    let autoMerged = false;
    let landedCommit: string | null = null;
    if (verdict.result === 'pass' && autonomy.mayAutoMerge(candidate.route, verdict) && deps.promoter) {
      const landed = await deps.promoter.promote(candidate);
      autoMerged = true;
      landedCommit = landed.landedCommit;
      mutatedProduction = true;
    }
    proposals.push({ proposal: candidate, gate: verdict, autoMerged, landedCommit });

    // EVAL-BAR stop: a gated-PASS proposal whose proposed after-floor meets the goal bar ends the run
    // (the bar is met — a traced stop). The proposal remains reviewable (never auto-promoted unless
    // autonomy allowed it above).
    if (verdict.result === 'pass') {
      const afterFloor = candidate.justification.after.reduce(
        (m, s) => Math.min(m, s.score),
        Number.POSITIVE_INFINITY,
      );
      if (afterFloor >= evalBar) {
        stoppedBy = 'eval-bar';
        break;
      }
    }
  }

  // If we exhausted the iteration budget, the bound is the tighter explicit ceiling (or the budget).
  if (proposals.length === maxIterations && stoppedBy === 'budget') {
    if (deps.budget?.maxFileTouches !== undefined && fileTouches >= deps.budget.maxFileTouches) {
      stoppedBy = 'file-touch';
    } else if (deps.budget?.maxToolCalls !== undefined && toolCalls >= deps.budget.maxToolCalls) {
      stoppedBy = 'tool-calls';
    }
  }

  return { goal, signals, proposals, stoppedBy, iterations: proposals.length, mutatedProduction };
}
