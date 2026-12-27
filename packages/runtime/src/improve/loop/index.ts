/**
 * @ever-zero/runtime · improve/loop — the self-improvement loop DRIVE (013-self-improvement, M2).
 *
 * The AS-BUILT target the contract names (docs/specs/013-self-improvement/contracts/
 * improvement-loop.contract.ts): the Observer/Reviewer/EvalGate/Promoter/AutonomyPolicy/BudgetGuard
 * that turn the SHIPPED loop surfaces (`0 review` / `0 loop`, the budget guard, the observe-signals
 * sources) into a real behavioural drive. Pure framework code (runtime only): it reaches the model
 * (where the live legs need one) through injected seams, never a vendor it imports, and never the
 * hosted platform (NFR-010).
 *
 * The pipeline: observe → review → propose → (preview) → gate → promote → (rollback), every
 * production-affecting change gated + reversible (FR-013/024/025/026/030), DELIVERY-only (FR-016/017/
 * 018), propose-never-push (FR-016).
 */

// The shapes (re-stated canonical contract, runtime-owned).
export type {
  GenerationTraceRef,
  EvalScore,
  LoopSignals,
  Observer,
  DeliveryWriteTarget,
  ImprovementAction,
  ProposalStatus,
  ImprovementProposal,
  Reviewer,
  PreviewEnvironment,
  EvalGateResult,
  EvalGate,
  DataModelKitTriple,
  Promoter,
  AutonomyPolicy,
  BudgetGuard,
  SelfImprovementLoop,
} from './contracts.js';
export { DELIVERY_WRITE_TARGETS } from './contracts.js';

// Observer.
export { FsObserver, observeSignals } from './observer.js';

// Reviewer + the write-set guard.
export {
  DeliveryReviewer,
  assertDeliveryOnly,
  DEFAULT_RATIONALE,
  DEFAULT_HOT_SHARE,
  DEFAULT_FAITHFULNESS_FLOOR,
} from './reviewer.js';
export type {
  ReviewResult,
  RejectedProposal,
  RationaleSource,
  DeliveryReviewerDeps,
} from './reviewer.js';

// EvalGate (the four-eval bar).
export {
  DeliveryEvalGate,
  goldenDiff,
  DEFAULT_FAITHFULNESS_SEAM,
  DEFAULT_POLICY_SEAM,
  DEFAULT_FAITHFULNESS_BAR,
  GOLDEN_REGRESSION_EPSILON,
} from './gate.js';
export type {
  DeliveryEvalGateDeps,
  FaithfulnessSeam,
  FaithfulnessVerdict,
  PolicySeam,
  AdvisoryJudgeSeam,
} from './gate.js';

// Promoter (alias re-point, no rebuild) + the creds-free in-memory seams.
export { AliasPromoter, inMemoryPromoterSeams } from './promoter.js';
export type {
  CommitSeam,
  AliasRepointSeam,
  PromotionRecord,
  AliasPromoterDeps,
} from './promoter.js';

// AutonomyPolicy (graduated per-route autonomy).
export { DefaultAutonomyPolicy } from './autonomy.js';
export type { AutonomyCycle, AutonomyPolicyInit } from './autonomy.js';

// BudgetGuard (at-runtime ceiling enforcement).
export { LoopBudgetGuard } from './budget-guard.js';
export type { LoopBudgetGuardInit, BudgetBreach } from './budget-guard.js';

// The assembled bounded drive.
export { driveLoop, runReview, HARD_ITERATION_CAP } from './drive.js';
export type {
  DriveLoopDeps,
  DriveResult,
  GatedProposal,
  ReviewDriveResult,
  LoopStop,
} from './drive.js';
