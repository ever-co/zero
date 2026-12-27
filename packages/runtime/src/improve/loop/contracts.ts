/**
 * @ever-zero/runtime · improve/loop — the self-improvement loop pipeline shapes (013-self-improvement).
 *
 * The AUTHORITATIVE design-time contract is docs/specs/013-self-improvement/contracts/
 * improvement-loop.contract.ts (+ replay.contract.ts). The AS-BUILT note there names THIS tree
 * (`packages/runtime/src/improve/loop/`) as where the M2 drive's Observer/Reviewer/EvalGate/Promoter/
 * AutonomyPolicy/BudgetGuard live. We RE-STATE the load-bearing shapes here so the runtime owns them
 * standalone (it must NOT import from docs/specs or from `apps/cli`, and — NFR-010 — must NOT depend
 * on the hosted platform). The shapes are structurally identical to the contract; the doc-block on
 * each traces the FR it satisfies.
 *
 * INVARIANTS the drive upholds (§52 Table 26, §76.4):
 *   - DELIVERY, NOT TRUTH: the loop may write ONLY {@link DeliveryWriteTarget}; a content-touching
 *     diff is REJECTED pre-PR (FR-016/017/018). It tunes HOW the site is delivered (cheaper/faster/
 *     safer), never WHAT it says.
 *   - PROPOSE, NEVER PUSH: the only output is a reviewable proposal (a PR ref); there is NO code path
 *     that mutates production directly (FR-016).
 *   - GATED + REVERSIBLE: every production-affecting change routes propose → preview → gate → promote;
 *     promote/rollback re-point an alias at an EXISTING artifact — no rebuild (FR-024/025/026).
 */

/* -------------------------------------------------------------------------- */
/* Signals (read-only) — FR-014, §52 Table 26                                  */
/* -------------------------------------------------------------------------- */

/**
 * A golden-eval result reported for a behaviour (replay.contract.ts `EvalScore`). A 0..1 golden /
 * faithfulness score per scenario, optionally compared against a `baseline` (the passing bar). The
 * Observer reads these from `.ever/evals/`; the gate diffs proposed-after against observed-before.
 */
export interface EvalScore {
  scenario: string;
  /** 0..1 golden / faithfulness score. */
  score: number;
  baseline?: number;
}

/** A reference into one generation trace the Observer draws on (a provenance row, FR-014). */
export interface GenerationTraceRef {
  resolvedIntent: string;
  groundingSnapshot: string;
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
  seed: number;
  tier: 0 | 1 | 2 | 3;
  cache: 'hit' | 'miss';
  engagement?: number;
  errors?: number;
  latencyMs?: number;
  userSignal?: number;
}

/**
 * The read-only inputs the Observer draws on (FR-014). EXACTLY the signals already committed in the
 * repo: the traffic rollup share-per-route, the golden/faithfulness eval scores, and the generation
 * traces. The loop never invents a signal — it observes what serving + evaluation already recorded.
 */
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

/**
 * The ONLY paths the loop may write (D10, §52). Content folders (`content/`, `.ever/journal/`, …)
 * are READ-ONLY to it. A proposal whose write-set is not a subset of these is rejected pre-PR.
 */
export type DeliveryWriteTarget =
  | '.ever/instructions.md'
  | '.ever/kit/'
  | '.ever/state.json'
  | 'ever.yml#cache'
  | 'ever.yml#models'
  | 'ever.yml#improve';

/** The closed set of delivery write targets, for membership checks (the write-set guard, FR-017). */
export const DELIVERY_WRITE_TARGETS: ReadonlySet<DeliveryWriteTarget> = new Set<DeliveryWriteTarget>([
  '.ever/instructions.md',
  '.ever/kit/',
  '.ever/state.json',
  'ever.yml#cache',
  'ever.yml#models',
  'ever.yml#improve',
]);

/** Cheaper/faster OR safer — never "what the site says" (FR-018, §52). */
export type ImprovementAction = 'promote' | 'distill' | 'block' | 'flag';

/** The lifecycle status of a proposal as it moves through the pipeline (contract `ImprovementProposal`). */
export type ProposalStatus =
  | 'proposed'
  | 'in-preview'
  | 'gated-pass'
  | 'gated-block'
  | 'landed'
  | 'rolled-back';

/**
 * One delivery-only improvement proposal (improvement-loop.contract.ts `ImprovementProposal`). The
 * write-set restriction is enforced BY CONSTRUCTION (see reviewer.ts `assertDeliveryOnly`): there is
 * no code path that mutates production directly (FR-016).
 */
export interface ImprovementProposal {
  /** "Propose, never push": the only output is a PR against the data repo (FR-016). */
  prRef: string;
  action: ImprovementAction;
  /** the route the signal that prompted this proposal came from (provenance). */
  route: string;
  /** MUST be ⊆ {@link DeliveryWriteTarget}; a content-touching diff is rejected pre-PR (FR-017, D10). */
  writes: DeliveryWriteTarget[];
  /** Eval justification recorded with the proposal & landing commit (FR-024). */
  justification: { before: EvalScore[]; after: EvalScore[]; note: string };
  /** the immutable preview (a link, never an iframe — FR-020/NFR-006). */
  preview: PreviewEnvironment;
  status: ProposalStatus;
}

/**
 * Offline review agent (FR-015) + proposer (FR-016/017/018). Compares outputs to goals + current best
 * practice and emits a delivery-only proposal set. The write-set restriction is enforced by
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
/* Gate — the four-eval bar (FR-022/023, §76.4)                                 */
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

/** The data/model/kit triple a promotion lands onto + a rollback pins (FR-024/025/026). */
export interface DataModelKitTriple {
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
}

export interface Promoter {
  /** Land a versioned commit + re-point production alias at an existing artifact — no rebuild (FR-024/025). */
  promote(
    proposal: ImprovementProposal,
  ): Promise<{ landedCommit: string; triple: DataModelKitTriple }>;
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
  maxToolCalls?: number; // same ceiling as any agent run (§76.4)
  maxFileTouches?: number; // same ceiling as any agent run (§76.4)
  /** On breach: degrade to cheap-tier default + emit a traced anomaly (NFR-008). Never silent. */
  onBreach(): 'degrade-to-cheap-tier-and-trace';
}

/**
 * The opt-in offline pipeline (FR-012/013): observe → review → propose → preview → gate → promote →
 * (rollback). Every production-affecting change routes through propose → preview → gate → promote
 * (FR-030). MUST NEVER touch the determinism/safety layer (NFR-002, Principle 10).
 */
export interface SelfImprovementLoop {
  enabled: boolean; // FR-012 (opt-in; site works fully when false)
  observer: Observer;
  reviewer: Reviewer;
  gate: EvalGate;
  promoter: Promoter;
  autonomy: AutonomyPolicy;
  budget: BudgetGuard;
}
