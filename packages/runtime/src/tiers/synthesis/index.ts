/**
 * Self-healing Tier-3 codegen loop (029-self-healing-codegen).
 *
 * Barrel for the bounded retry controller that turns the Tier-3 pipeline (model emits TS/TSX → Oxc
 * transpile → §58 validate → sandbox load → cache) from a single pass into a re-prompt-with-exact-
 * error loop with escalation, a dual bound (N≈3 AND the §25 budget), and a safe fallback. The loop
 * orchestrates the consumed seams (Transformer/PolicyGate/Sandbox/AgentProvider/budget/cache); it
 * imports no vendor (NFR-007). See ./contracts.ts for the M0 note.
 */

export type {
  FailureStage,
  Position,
  SourceSpan,
  PolicyRejectReason,
  CompileError,
  Tier3Intent,
  ModelRef as HealModelRef,
  SafetyProfileRef,
  CacheKey as HealCacheKey,
  TranspileSeam,
  TranspileResult,
  PolicyGateSeam,
  GateOutcome,
  SandboxSeam,
  LoadOutcome,
  RegenerateSeam,
  RequestBudgetHandle,
  CacheSeam,
  FallbackSeam,
  GenerationParams,
  EscalationPolicy,
  RetryBudget,
  ExhaustReason,
  HealContext,
  HealOutcome,
  HealController,
  HealControllerDeps,
  HealedArtifact,
  SafeFallback,
  RenderPlanRef,
  HealEvent,
  CodegenAttempt,
  AttemptResult,
} from './contracts.js';

export {
  transpileError,
  validateError,
  sandboxLoadError,
  isRepromptable,
  classify as classifyCompileError,
} from './feedback.js';
export { DEFAULT_ESCALATION, paramsFor, modelBumped, type BaseModel } from './escalation.js';
export {
  escalationPolicyFromConfig,
  type SynthesisConfig,
  type SynthesisEscalationConfig,
} from './escalation-config.js';
export { checkBudget, type BudgetGate } from './budget.js';
export { selectFallback } from './fallback.js';
export { passOutcome, fallbackOutcome } from './outcome.js';
export {
  attemptEvent,
  outcomeEvent,
  NOOP_HEAL_EVENTS,
  type HealEventSink,
} from './events.js';
export { runAttempt } from './attempt.js';
export { createHealController } from './heal-loop.js';
export { synthesizeWithHeal } from './synthesis.js';
export {
  lowerPlanToTsx,
  CodegenLoweringError,
  type LowerOptions,
} from './lower-tsx.js';
