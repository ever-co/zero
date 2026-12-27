/**
 * Contract: the self-improvement loop pipeline interfaces + the `0 loop` / `0 review` CLI surfaces.
 *
 * Feature: 013-self-improvement
 * Traces: design §14 (observe→review→propose→gate→commit), §52/Table 26 (delivery not truth),
 *         §76.4 (operating the loop safely: propose-never-push, preview-as-link, eval gate,
 *         alias re-point promote/rollback, graduated per-route autonomy), §76.5 (budgets),
 *         §62 (per-PR preview, promote/rollback as alias re-points), §38.2 Table 31 (`0 loop`,
 *         `0 review`), Appendix C.5 (a delivery-only, eval-justified edit to .ever/instructions.md),
 *         Constitution Principle 10.
 *
 * DESIGN SKETCH, not the shipped module. Implementation lives in
 * `packages/runtime/src/improve/loop/` + `apps/cli/src/commands/{loop,review}.ts`.
 *
 * AS-BUILT (added during the docs↔code alignment pass — additive; this sketch is retained):
 *   There is no `packages/runtime/src/improve/loop/` tree (research.md D15). The shipped pieces:
 *     - `0 review` / `0 loop` CLI surfaces → `apps/cli/src/commands/{review,loop}.ts`
 *       (`ReviewCommand`/`LoopCommand` shapes below). `0 loop` refuses to start uncapped via
 *       `BudgetGuard`-equivalent `parseLoopBudget` (`apps/cli/src/loop-budget.ts`, `LoopBudget`/
 *       `LoopStop` in `apps/cli/src/contracts.ts`). The runtime drive (Observer/Reviewer/Promoter)
 *       is `TODO(M2)` — both return empty `proposals` today (research.md G2).
 *     - `LoopSignals` (read-only Observer inputs) → `packages/runtime/src/{traffic,demand,trace}/`
 *       (the rollup, the demand harvest shapes, and trace provenance the loop observes, FR-014).
 *     - The v2 shape-growth arm (ShapeProposer/EvalGate-for-shape/AutonomyPolicy-for-shape/Promoter)
 *       is realised in `@ever-zero/plugin-self-building` (feature 028): `shape/propose-shape.ts`
 *       (`ShapeProposer`/`SHAPE_DIMENSIONS`), `gate/gate.ts` (the four-eval `gateProposal`),
 *       `gate/autonomy.ts` (`faithfulnessBarFor`/`reviewModeFor` — route creation is stricter),
 *       and `manifest/route-manifest.ts` (`upsertRoute`/`retireRoute`), surfaced as `0 synthesize`.
 *   The interfaces below remain the authoritative shapes the M2 drive implements.
 */

import type { EvalScore } from './replay.contract';

/* -------------------------------------------------------------------------- */
/* Signals (read-only) — FR-014, §52 Table 26                                  */
/* -------------------------------------------------------------------------- */

export interface GenerationTraceRef {
  resolvedIntent: string;
  groundingSnapshot: string;
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
  seed: number;
  tier: 0 | 1 | 2 | 3;
  cache: 'hit' | 'miss';
  engagement?: number; errors?: number; latencyMs?: number; userSignal?: number;
}

export interface LoopSignals {
  traffic: { path: '.ever/traffic/'; routes: ReadonlyArray<{ route: string; share: number }> };
  evals: { path: '.ever/evals/'; scores: ReadonlyArray<EvalScore> };
  traces: ReadonlyArray<GenerationTraceRef>;
}

/** Read-only observer: draws ONLY on signals already in the repo + traces (FR-014). */
export interface Observer {
  observe(): Promise<LoopSignals>;
}

/* -------------------------------------------------------------------------- */
/* Propose — delivery only, never facts; PR only (FR-016/017/018, D10)          */
/* -------------------------------------------------------------------------- */

/** The ONLY paths the loop may write (D10, §52). Content folders are read-only to it. */
export type DeliveryWriteTarget =
  | '.ever/instructions.md'
  | '.ever/kit/'
  | '.ever/state.json'
  | 'ever.yml#cache'
  | 'ever.yml#models'
  | 'ever.yml#improve';

/** Cheaper/faster OR safer — never "what the site says" (FR-018, §52). */
export type ImprovementAction = 'promote' | 'distill' | 'block' | 'flag';

export interface ImprovementProposal {
  /** "Propose, never push": the only output is a PR against the data repo (FR-016). */
  prRef: string;
  action: ImprovementAction;
  /** Must be ⊆ DeliveryWriteTarget; a content-touching diff is rejected pre-PR (FR-017, D10). */
  writes: DeliveryWriteTarget[];
  /** Eval justification recorded with the proposal & landing commit (FR-024). */
  justification: { before: EvalScore[]; after: EvalScore[]; note: string };
  preview: PreviewEnvironment;
  status: 'proposed' | 'in-preview' | 'gated-pass' | 'gated-block' | 'landed' | 'rolled-back';
}

/**
 * Offline review agent (FR-015) + proposer (FR-016/017/018). Compares outputs to goals and
 * current best practice; emits a delivery-only PR. The write-set restriction is enforced by
 * construction — there is NO code path that mutates production directly (FR-016).
 */
export interface Reviewer {
  review(signals: LoopSignals): Promise<ImprovementProposal[]>;
}

/* -------------------------------------------------------------------------- */
/* Preview — link, never iframe; bi-modal (FR-019/020/021, NFR-006)             */
/* -------------------------------------------------------------------------- */

export interface PreviewEnvironment {
  /** Unique, immutable URL opened as a LINK — never an iframe (FR-020, NFR-006). */
  url: string;
  immutable: true;
  /** Same artifact, two projections (FR-021, constitution §7). */
  review: { humanHtml: string; agentDiff: string };
}

/* -------------------------------------------------------------------------- */
/* Gate — consumed from feature 017 (FR-022/023, §76.4)                         */
/* -------------------------------------------------------------------------- */

export interface EvalGateResult {
  goldenSnapshotDiff: EvalScore[];
  faithfulnessRegressed: boolean;
  policyRegressed: boolean;
  /** Advisory only — MUST NOT be the sole gate (FR-022). */
  llmJudgeAdvisory?: { verdict: string; confidence: number };
  /** A regression blocks the PR, not users (FR-023). */
  result: 'pass' | 'block';
}

export interface EvalGate {
  /** Block if any golden regresses, or faithfulness/policy/safety regresses (FR-023). */
  evaluate(proposal: ImprovementProposal): Promise<EvalGateResult>;
}

/* -------------------------------------------------------------------------- */
/* Promote / Rollback — alias re-points, no rebuild (FR-024/025/026, §76.4)      */
/* -------------------------------------------------------------------------- */

export interface DataModelKitTriple {
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
}

export interface Promoter {
  /** Land a versioned commit + re-point production alias at an existing artifact — no rebuild (FR-024/025). */
  promote(proposal: ImprovementProposal): Promise<{ landedCommit: string; triple: DataModelKitTriple }>;
  /** One-command revert: pin the previous triple — content via Git, model/kit via config (FR-026). */
  rollback(toTriple: DataModelKitTriple): Promise<{ rebuilt: false }>;
}

/* -------------------------------------------------------------------------- */
/* Autonomy + budget guard (FR-027/028, §76.4/.5, D9/D11)                       */
/* -------------------------------------------------------------------------- */

export interface AutonomyPolicy {
  /** Default everywhere until a route earns autonomy (D9). */
  readonly default: 'human-approved';
  /** Per-route dial keyed on faithfulness history (§76.3). */
  perRoute: Record<string, 'human-approved' | 'auto-merge'>;
  /** The exact bar is OPEN in the design (§28); operator-set, never hard-coded (D9). */
  autoBar?: { goldenMin?: number; faithfulnessNonRegressionCycles?: number };
  /** Decide whether a gated-pass proposal may auto-merge on its route (FR-027). */
  mayAutoMerge(route: string, gate: EvalGateResult): boolean;
}

export interface BudgetGuard {
  perClientCap?: number;
  perRouteCap?: number;
  maxToolCalls?: number;   // same ceiling as any agent run (§76.4)
  maxFileTouches?: number; // same ceiling as any agent run (§76.4)
  /** On breach: degrade to cheap-tier default + emit a traced anomaly (NFR-008). Never silent. */
  onBreach(): 'degrade-to-cheap-tier-and-trace';
}

/* -------------------------------------------------------------------------- */
/* The pipeline + CLI surfaces (FR-013/030)                                     */
/* -------------------------------------------------------------------------- */

/**
 * The opt-in offline pipeline (FR-012/013):
 *   observe → review → propose → preview → gate → promote → (rollback)
 * Every production-affecting change routes through propose → preview → gate → promote (FR-030).
 * MUST NEVER touch the determinism/safety layer (NFR-002, Principle 10).
 */
export interface SelfImprovementLoop {
  enabled: boolean;            // FR-012 (opt-in; site works fully when false)
  observer: Observer;
  reviewer: Reviewer;
  gate: EvalGate;
  promoter: Promoter;
  autonomy: AutonomyPolicy;
  budget: BudgetGuard;
}

/** `0 review` — run the review/propose pass only (§38.2, §44). No production mutation. */
export interface ReviewCommand {
  run(): Promise<ImprovementProposal[]>;
}

/**
 * `0 loop "<goal>"` — bounded autonomous work toward a stop bar (eval + budget), §38.2.
 * Bounded so it "cannot run away" (FR-028); still routes every production-affecting change
 * through propose → preview → gate → promote (FR-030).
 */
export interface LoopCommand {
  run(goal: string): Promise<{ proposals: ImprovementProposal[]; stoppedBy: 'eval-bar' | 'budget' }>;
}
