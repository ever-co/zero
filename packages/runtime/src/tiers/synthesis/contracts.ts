/**
 * Heal-loop contracts — the bounded self-healing Tier-3 codegen loop (029, §9.3).
 *
 * AUTHORITATIVE SHAPE: docs/specs/029-self-healing-codegen/contracts/{heal-loop,compile-error}.ts. The
 * loop ORCHESTRATES seams owned elsewhere (Transformer §9.3/§30, PolicyGate §58/016, Sandbox
 * §9.4/016, AgentProvider 007, per-request budget §25/003, cache+promotion §8/003) and imports
 * only their interface SHAPES — no vendor (Oxc, a model SDK, a gate impl) (NFR-007, P8). The loop
 * lives INSIDE this package (the Tier-3 miss path). These shapes will move to / re-export from
 * @ever-zero/core once published (M0); mirrored here so the controller compiles standalone.
 *
 * The rule the contract encodes (NFR-001/003, P3/P6): the artifact the loop caches/serves has
 * ALWAYS passed transpile + the §58 gate + sandbox load; on exhaustion it serves a valid-by-
 * construction template, never broken code. Every retry passes the SAME gate; a retry never widens
 * capability or bypasses the gate (FR-011).
 */

// ---- the exact error feedback (compile-error.ts) -------------------------------------------

/** Which stage of the Tier-3 pipeline failed (§9.3). All three feed the same loop (FR-003). */
export type FailureStage = 'transpile' | 'validate' | 'sandbox-load';

export interface Position {
  line: number; // 1-based
  column: number; // 1-based
}

/** The offending source span the model is asked to repair (§9.3 "offending span"). */
export interface SourceSpan {
  start: Position;
  end: Position;
}

/** A §58 policy reject reason, mirrored from feature 016's GateReject.reason (FR-014). */
export type PolicyRejectReason =
  | 'banned-pattern'
  | 'module-not-allowed'
  | 'network-not-allowed'
  | 'budget-exceeded'
  | 'sri-mismatch'
  | 'spend-cap-exceeded';

/** The exact failure fed back to the model on a retry — the LOAD-BEARING input (FR-002, FR-014). */
export interface CompileError {
  stage: FailureStage;
  message: string;
  location?: Position;
  span?: SourceSpan;
  /** Only when stage === 'validate': the §58 policy rule / reject reason that tripped (FR-014). */
  ruleId?: string;
  rejectReason?: PolicyRejectReason;
  /** raw diagnostic source, for observability / classification (FR-012). */
  raw?: unknown;
}

// ---- ambient types owned elsewhere (placeholders for the contract) -------------------------

/** The Tier-3 intent the Agent generates from (owned by 003/007). */
export interface Tier3Intent {
  id: string;
}
/** A model identity (owned by 002/007). A bump changes model-version (§25). */
export interface ModelRef {
  id: string;
  version: string;
}
/** A reference to the active §58 safety profile (owned by 016). */
export interface SafetyProfileRef {
  name: 'strict' | 'balanced' | 'trusted';
}
/** The §10 cache key (owned by 003). */
export interface CacheKey {
  intent: string;
  dataVersion: string;
  modelVersion: string;
  seed: string;
  kitVersion: string;
}

// ---- consumed seam edges (owned elsewhere; the interface the loop touches) ------------------

export interface TranspileSeam {
  transpile(source: string): Promise<TranspileResult>;
}
export type TranspileResult =
  | { ok: true; js: string }
  | { ok: false; error: CompileError /* stage: 'transpile' */ };

export interface PolicyGateSeam {
  gate(js: string, profile: SafetyProfileRef): Promise<GateOutcome>;
}
export type GateOutcome =
  | { ok: true }
  | { ok: false; error: CompileError /* stage: 'validate', carries ruleId (FR-014) */ };

export interface SandboxSeam {
  load(js: string): Promise<LoadOutcome>;
}
export type LoadOutcome =
  | { ok: true; artifact: HealedArtifact }
  | { ok: false; error: CompileError /* stage: 'sandbox-load' */ };

export interface RegenerateSeam {
  generate(intent: Tier3Intent, params: GenerationParams, feedback?: CompileError): Promise<string>;
}

export interface RequestBudgetHandle {
  wouldExceed(next: GenerationParams): boolean;
  remainingMs(): number;
  remainingCost(): number;
}

export interface CacheSeam {
  put(artifact: HealedArtifact): Promise<void>;
}

export interface FallbackSeam {
  select(intent: Tier3Intent, reason: ExhaustReason): Promise<SafeFallback>;
}

// ---- escalation & budget (OWNED by this feature) -------------------------------------------

export interface GenerationParams {
  temperature: number; // +δ per attempt after the first (FR-005, LLMloop +0.1/iter)
  model: ModelRef; // base model; MAY be the stronger model on the FINAL attempt (FR-005)
}

/** attempt index → params. Declarative (P1); deterministic in structure (FR-015, P3). */
export interface EscalationPolicy {
  baseTemperature: number;
  temperatureStep: number; // δ (FR-005)
  finalAttemptModel?: ModelRef; // §9.3 "and/or model on later attempts"
  /** [NEEDS CLARIFICATION default — a model bump changes model-version, breaking the §25 key.] */
  modelBumpEnabled: boolean;
}

/** Dual bound: N attempts AND the §25 per-request budget — whichever binds first (FR-004/FR-008). */
export interface RetryBudget {
  maxAttempts: number; // N ≈ 3 (§9.3 / §65.1)
  requestBudget: RequestBudgetHandle; // §25 (FR-008)
}

export type ExhaustReason = 'attempts-exhausted' | 'budget-exhausted';

// ---- the controller (OWNED by this feature) ------------------------------------------------

export interface HealContext {
  budget: RetryBudget;
  policy: EscalationPolicy;
  /** The §58 profile — IMMUTABLE across attempts (NFR-003, FR-011). A retry never mutates it. */
  profile: SafetyProfileRef;
  seed: string; // reproducibility (§25, P3)
  routeId: string; // for budget caps + observability (§76.5, FR-012)
}

export type HealOutcome =
  | { kind: 'first-pass'; artifact: HealedArtifact; attempts: 1 }
  | { kind: 'healed'; artifact: HealedArtifact; attempts: number }
  | { kind: 'fallback'; fallback: SafeFallback; attempts: number };

export interface HealController {
  heal(intent: Tier3Intent, ctx: HealContext): Promise<HealOutcome>;
}

/** Wire the controller to its consumed seams (DI; no vendor referenced — P8, NFR-007). */
export interface HealControllerDeps {
  regenerate: RegenerateSeam; // 007
  transpile: TranspileSeam; // §9.3 / Transformer provider
  policyGate: PolicyGateSeam; // 016 / §58
  sandbox: SandboxSeam; // 016 / §9.4
  cache: CacheSeam; // 003 / §8
  fallback: FallbackSeam; // 003 / §8 (Tier-2 / DSL)
  emit(event: HealEvent): void; // 017 / §76.2
}

// ---- artifacts & observability -------------------------------------------------------------

export interface HealedArtifact {
  compiledJs: string; // post-gate, sandbox-loaded (§9.3)
  healed: boolean; // provenance only — NOT a cache-key field by default (Spec Clarification #5)
  attempts: number; // observability (FR-012)
  cacheKey: CacheKey; // owned by 003 (§10)
}

export interface SafeFallback {
  kind: 'tier-2-template' | 'constrained-dsl';
  templateId?: string;
  reason: ExhaustReason;
  /**
   * The REAL, valid-by-construction Tier-2 render plan the fallback produced (029, §9.3 / §8, FR-007).
   *
   * On exhaustion the heal loop does not just NAME the cheaper tier — the default {@link FallbackSeam}
   * (../default-seams.ts `defaultHealFallback`) actually RE-RENDERS at Tier-2 (the constrained
   * template-fill, run with the boot-resolved offline AgentProvider) and attaches the filled plan here,
   * so a failed Tier-3 codegen genuinely DEGRADES to a served Tier-2 render — not an advisory descriptor.
   * OPTIONAL so a descriptor-only fallback (a deployment that selects but defers the re-render) still
   * type-checks; the runtime serves this plan when present (generate.ts), else keeps the descriptor.
   */
  plan?: RenderPlanRef;
}

/**
 * The validated render plan a {@link SafeFallback} carries — the json-render IR + provenance + links
 * (../../types.ts `RenderPlan`). Mirrored structurally so the contracts module stays self-contained
 * (no value import); it is the IDENTICAL shape the runtime serves at every tier (§55, §75.3).
 */
export interface RenderPlanRef {
  ir: unknown;
  provenance: unknown[];
  links: unknown[];
}

export interface HealEvent {
  kind: 'attempt' | 'fallback' | 'healed' | 'first-pass';
  attemptIndex?: number;
  stage?: FailureStage;
  errorClass?: string;
  escalation?: { temperature: number; modelBumped: boolean };
  outcome?: HealOutcome['kind'];
  routeId: string;
  at: string; // ISO
}

/** One pass through generate → transpile → validate → sandbox-load (§9.3). */
export interface CodegenAttempt {
  index: number; // 1-based; 1 = first pass
  params: GenerationParams;
  result: AttemptResult;
}
export type AttemptResult =
  | { ok: true; artifact: HealedArtifact }
  | { ok: false; error: CompileError };
