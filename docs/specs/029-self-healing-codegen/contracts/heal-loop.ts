/**
 * Contract: HealController — the bounded self-healing compile loop for Tier-3 codegen.
 *
 * Feature 029-self-healing-codegen. Spec ../spec.md · Plan ../plan.md · Data model ../data-model.md.
 * Design anchors: §9.3 (the `model emits TS/TSX → Oxc transpile → validate → sandbox → cache`
 * pipeline + "Self-healing on compile failure" — bounded retry N≈3, exact-error re-prompt,
 * escalate temperature/model, fall back to the DSL/Tier-2 template, healed at most once),
 * §9 keystone (constrained decoding parses; the heal loop makes it compile), §58 (the policy
 * gate the loop reacts to), §25 (the per-request budget the loop runs inside), §26 (the
 * latency-tail risk this mitigates). Constitution P2/P3/P4/P6.
 *
 * The loop ORCHESTRATES, it does not own: the Transformer (Oxc, §9.3 / §30), the PolicyGate
 * (§58 / 016), the Sandbox (§9.4 / 016), the AgentProvider (§9 / 007), the per-request budget
 * (§25 / 003), and the cache + promotion loop (§8 / 003). It imports only their interface shapes
 * from @ever-zero/core — no vendor (Oxc, a model SDK, a gate impl) is referenced here (NFR-007, P8).
 *
 * The rule the contract encodes (NFR-001/003, P3/P6): the artifact the loop ultimately
 * caches/serves has ALWAYS passed transpile + the §58 gate + sandbox load; on exhaustion it
 * serves a valid-by-construction template, never broken code. Every retry passes the SAME gate;
 * a retry never widens capability or bypasses the gate (FR-011).
 */

import type { CompileError, FailureStage } from "./compile-error";

// ---- consumed seam edges (owned elsewhere; shown as the interface the loop touches) --------

/** Transformer seam (Oxc default, §9.3 / §30). Owned by the Transformer provider; CONSUMED. */
export interface TranspileSeam {
  /** Transpile TS/TSX → cross-browser JS, or return a transpile diagnostic (FR-003). */
  transpile(source: string): Promise<TranspileResult>;
}
export type TranspileResult =
  | { ok: true; js: string }
  | { ok: false; error: CompileError /* stage: 'transpile' */ };

/** PolicyGate seam (§58 / feature 016). CONSUMED. The loop reacts to a reject; never disables it. */
export interface PolicyGateSeam {
  /** Gate one unit of generated code under the IMMUTABLE profile, before compile (FR-011, NFR-003). */
  gate(js: string, profile: SafetyProfileRef): Promise<GateOutcome>;
}
export type GateOutcome =
  | { ok: true }
  | { ok: false; error: CompileError /* stage: 'validate', carries ruleId (FR-014) */ };

/** Sandbox seam (Worker/WASM, §9.4 / feature 016). CONSUMED. A load failure feeds the loop (FR-003). */
export interface SandboxSeam {
  /** Attempt to load the gated, compiled artifact in the sandbox (FR-003). */
  load(js: string): Promise<LoadOutcome>;
}
export type LoadOutcome =
  | { ok: true; artifact: HealedArtifact }
  | { ok: false; error: CompileError /* stage: 'sandbox-load' */ };

/** AgentProvider regenerate surface (§9 / feature 007). CONSUMED. Regeneration = the Agent
 *  re-handling the request with the exact error appended (P2, NFR-005). Constrained decoding
 *  stays the Agent's first line of defense (FR-010, NFR-006). */
export interface RegenerateSeam {
  /**
   * Generate (or regenerate) Tier-3 code. On a retry, `feedback` carries the exact prior error
   * (message + location + offending span + ruleId) so the model repairs the actual failure
   * (FR-002, FR-014). `params` carries the attempt's temperature / model (FR-005).
   */
  generate(intent: Tier3Intent, params: GenerationParams, feedback?: CompileError): Promise<string>;
}

/** Per-request budget handle (§25 / §76.5 / 003). CONSUMED — the loop reads it, never sets caps. */
export interface RequestBudgetHandle {
  /** True if the next attempt would exceed the remaining latency/cost budget (FR-008). */
  wouldExceed(next: GenerationParams): boolean;
  remainingMs(): number;
  remainingCost(): number;
}

/** Cache + promotion seam (§8 / §10 / 003). CONSUMED — the loop writes the passing artifact. */
export interface CacheSeam {
  /** Cache + enqueue for promotion (3→1→2→0, §8). "Healed at most once" (FR-009). */
  put(artifact: HealedArtifact): Promise<void>;
}

/** Tier-2 fallback selector (§8 distilled templates / constrained DSL). CONSUMED. */
export interface FallbackSeam {
  /** Select the safe, valid-by-construction fallback on exhaustion (FR-007). */
  select(intent: Tier3Intent, reason: ExhaustReason): Promise<SafeFallback>;
}

// ---- escalation & budget (OWNED by this feature) -------------------------------------------

export interface GenerationParams {
  temperature: number; // +δ per attempt after the first (FR-005, LLMloop +0.1/iter)
  model: ModelRef;     // base model; MAY be the stronger model on the FINAL attempt (FR-005)
}

/** attempt index → params. Declarative (P1); deterministic in structure (FR-015, P3). */
export interface EscalationPolicy {
  baseTemperature: number;
  temperatureStep: number; // δ (FR-005)
  finalAttemptModel?: ModelRef; // §9.3 "and/or model on later attempts"
  /** DEFAULT OFF (Governance, Clarification #1/#5). Off => temperature-only on the same model,
   *  preserving the (intent,data-version,model-version,seed) key. On => the escalated model-version
   *  is recorded in the cache key of the resulting artifact (FR-005a/FR-009a), so reproducibility
   *  is never silently broken. */
  modelBumpEnabled: boolean;
}

/** Dual bound: N attempts AND the §25 per-request budget — whichever binds first (FR-004/FR-008). */
export interface RetryBudget {
  maxAttempts: number; // N ≈ 3 (§9.3 / §65.1)
  requestBudget: RequestBudgetHandle; // §25 (FR-008)
}

export type ExhaustReason = "attempts-exhausted" | "budget-exhausted";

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
  | { kind: "first-pass"; artifact: HealedArtifact; attempts: 1 }
  | { kind: "healed"; artifact: HealedArtifact; attempts: number }
  | { kind: "fallback"; fallback: SafeFallback; attempts: number };

export interface HealController {
  /**
   * Run the bounded heal loop for ONE Tier-3 request. Cold miss path only (FR-013, NFR-002).
   *
   * INVARIANTS:
   *  - Stops on the first attempt that passes transpile + gate + sandbox-load (FR-006).
   *  - Bounded by maxAttempts AND the §25 budget, whichever binds first (FR-004, FR-008).
   *  - On exhaustion, returns a `fallback` (constrained DSL / Tier-2 template) — never broken
   *    code, never an unbounded loop (FR-007). MUST NOT throw on a generation failure.
   *  - Every attempt passes the SAME `profile`; a retry never widens capability or bypasses the
   *    gate (FR-011, NFR-003).
   *  - A `healed`/`first-pass` artifact is handed to the cache + promotion loop — healed at most
   *    once (FR-009).
   *  - Emits a HealEvent per attempt and per fallback (FR-012).
   */
  heal(intent: Tier3Intent, ctx: HealContext): Promise<HealOutcome>;
}

/** Wire the controller to its consumed seams (DI; no vendor referenced — P8, NFR-007). */
export interface HealControllerDeps {
  regenerate: RegenerateSeam; // 007
  transpile: TranspileSeam;   // §9.3 / Transformer provider
  policyGate: PolicyGateSeam; // 016 / §58
  sandbox: SandboxSeam;       // 016 / §9.4
  cache: CacheSeam;           // 003 / §8
  fallback: FallbackSeam;     // 003 / §8 (Tier-2 / DSL)
  emit(event: HealEvent): void; // 017 / §76.2
}

/**
 * AS SHIPPED (FR-019), `createHealController` accepts an OPTIONAL second argument `baseModel:
 * ModelRef` (default `{ id: 'base', version: '1' }`) so the escalation policy escalates FROM the
 * route's pinned base model. The shipped surface lives in
 * packages/runtime/src/tiers/synthesis/contracts.ts (the consolidated mirror of THIS file +
 * compile-error.ts, with an M0 note that the seam types will move to / re-export from @ever-zero/core
 * once published), and is re-exported from the synthesis index.ts and the runtime root index.ts.
 */
export declare function createHealController(deps: HealControllerDeps, baseModel?: ModelRef): HealController;

// ---- artifacts & observability -------------------------------------------------------------

export interface HealedArtifact {
  compiledJs: string; // post-gate, sandbox-loaded (§9.3)
  healed: boolean;    // provenance only — NOT a cache-key field by default (Spec Clarification #5)
  attempts: number;   // observability (FR-012)
  cacheKey: CacheKey; // owned by 003 (§10)
}

export interface SafeFallback {
  kind: "tier-2-template" | "constrained-dsl";
  templateId?: string;
  reason: ExhaustReason;
}

export interface HealEvent {
  kind: "attempt" | "fallback" | "healed" | "first-pass";
  attemptIndex?: number;
  stage?: FailureStage;
  errorClass?: string;
  escalation?: { temperature: number; modelBumped: boolean };
  outcome?: HealOutcome["kind"];
  routeId: string;
  at: string; // ISO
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
  name: "strict" | "balanced" | "trusted";
}
/** The §10 cache key (owned by 003). */
export interface CacheKey {
  intent: string;
  dataVersion: string;
  modelVersion: string;
  seed: string;
  kitVersion: string;
}
