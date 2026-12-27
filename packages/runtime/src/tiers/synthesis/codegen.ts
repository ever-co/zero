/**
 * The Tier-3 CODEGEN heal bridge — runs the bounded self-healing loop on the live miss path (§9.3).
 *
 * `generate.ts` produces the streamed TTFB synthesis via `synthesize()` (the render path). The §9.3
 * CODEGEN path — where the model's emitted TS/TSX must transpile, clear the §58 gate, and load in the
 * sandbox — is a BOUNDED self-healing LOOP, not a single pass. This module is the bridge the generate
 * stage calls to run that loop: it LOWERS the synthesized plan to real component source (the §004 IR→TSX
 * codegen, {@link lowerPlanToTsx}), builds the dual-bounded {@link HealContext} (N≈3 AND the §25 budget),
 * constructs the creds-free DEFAULT seams, and drives `synthesizeWithHeal(createHealController(...))`. On
 * a real first-attempt failure the controller RE-PROMPTS with the EXACT error and retries; on exhaustion
 * it falls back to a Tier-2 template — never broken code (FR-007).
 *
 * The bridge is INERT for a well-formed plan: the lowered source transpiles, clears the gate, and loads
 * on attempt 1 (a `first-pass` outcome), so the streamed render is unchanged. It ENGAGES — i.e. re-runs —
 * only when the lowered source GENUINELY fails transpile/§58/sandbox (e.g. a malformed plan lowers to
 * source that cannot compile, or a plan lowers to ambient-authority/off-allowlist code the gate rejects).
 * There is NO synthetic marker: the failure is real, so the re-run is real (re-audit #1/#2).
 *
 * Grounding: §9.3 (the heal loop on the Tier-3 codegen path), §004 (the render IR), §25 (the per-request
 * budget bound), §75.3 (the AgentProvider token), FR-002/004/007/008/013, NFR-001/002/007.
 */

import { createHealController } from "./heal-loop.js";
import { synthesizeWithHeal } from "./synthesis.js";
import {
  DEFAULT_HEAL_PROFILE,
  createDefaultHealDeps,
  type DefaultHealDepsOptions,
} from "./default-seams.js";
import { CodegenLoweringError, lowerPlanToTsx } from "./lower-tsx.js";
import { DEFAULT_ESCALATION } from "./escalation.js";
import {
  escalationPolicyFromConfig,
  type SynthesisEscalationConfig,
} from "./escalation-config.js";
import type {
  EscalationPolicy,
  HealContext,
  HealOutcome,
  RequestBudgetHandle,
  Tier3Intent,
} from "./contracts.js";
import type { AgentProvider } from "../../providers.js";
import type { RenderPlan, RenderRequest } from "../../types.js";

/** N≈3 — the §9.3 / §65.1 attempt cap (the default attempt bound when the caller passes none). */
export const DEFAULT_HEAL_ATTEMPTS = 3;

/**
 * A generous default per-request budget that never binds — the §25 budget bound is the OTHER half of
 * the dual bound, but a deployment threads its real RequestBudgetHandle through {@link runCodegenHeal}.
 * The default never short-circuits so the attempt cap is what binds on the creds-free wiring path.
 *
 * EXPORTED (additive, for testability + parity with the other seam helpers in this tier, e.g.
 * `esmToCjs`/`stripTypes`/`transpileBackend`): the handle's `wouldExceed` is consulted by the budget
 * gate (./budget.ts `checkBudget`) and its `remainingMs`/`remainingCost` are the §25 observability
 * fields a real deployment's budget consults — all three return the never-binding constants here so the
 * attempt cap N is what binds on the creds-free wiring path.
 */
export function looseRequestBudget(): RequestBudgetHandle {
  return { wouldExceed: () => false, remainingMs: () => Number.POSITIVE_INFINITY, remainingCost: () => Number.POSITIVE_INFINITY };
}

/** Per-call knobs for the codegen heal bridge — all OPTIONAL; defaults keep the bridge inert. */
export interface CodegenHealOptions extends DefaultHealDepsOptions {
  /** The attempt cap N (§9.3). Defaults to {@link DEFAULT_HEAL_ATTEMPTS} (≈3). */
  maxAttempts?: number;
  /** The §25 per-request budget handle — the SECOND half of the dual bound. Defaults to loose. */
  requestBudget?: RequestBudgetHandle;
  /**
   * The OPT-IN escalation policy the loop escalates under (029 FR-005/FR-005a, §9.3). Two forms are
   * accepted so the operator-facing config reaches the live request path (the FR-005a gap):
   *
   *  - `escalation` — the DECLARATIVE `synthesis.escalation` config block
   *    ({@link SynthesisEscalationConfig}: `modelBumpOnLastAttempt` + `strongerModel` + temps). It is
   *    mapped onto the loop's {@link EscalationPolicy} via the governance bridge
   *    {@link escalationPolicyFromConfig} — the ONLY place the flag is honored, additive + defaulting.
   *    This is the form a deployment threads from its resolved `config.synthesis?.escalation`, so
   *    `synthesis.escalation.modelBumpOnLastAttempt` is now operator-reachable end-to-end.
   *  - `policy` — a fully-formed {@link EscalationPolicy} for a caller that constructs one directly
   *    (the tests, a programmatic host). Wins over `escalation` when both are supplied.
   *
   * DEFAULT (neither supplied) = {@link DEFAULT_ESCALATION} — temperature-only, NO model bump, the
   * reproducible default (the prior behaviour, byte-unaffected).
   */
  escalation?: SynthesisEscalationConfig;
  /** A fully-formed escalation policy (wins over {@link escalation}); DEFAULT {@link DEFAULT_ESCALATION}. */
  policy?: EscalationPolicy;
}

/**
 * Resolve the {@link EscalationPolicy} the loop runs from the per-call knobs — the ONE seam that makes
 * FR-005a operator-reachable. Precedence: an explicit `policy` (a programmatic caller) → the declarative
 * `escalation` config mapped through {@link escalationPolicyFromConfig} (a deployment's
 * `synthesis.escalation`) → {@link DEFAULT_ESCALATION} (the reproducible default). Never mutates input.
 */
export function resolveEscalationPolicy(opts: CodegenHealOptions): EscalationPolicy {
  if (opts.policy) return opts.policy;
  if (opts.escalation) return escalationPolicyFromConfig({ escalation: opts.escalation });
  return DEFAULT_ESCALATION;
}

/**
 * @deprecated The legacy `__forceHeal` probe — RETAINED for export-stability (no public API removed),
 * but {@link codegenSourceFor} no longer consults it. The heal loop now re-runs on REAL transpile/§58/
 * sandbox failures of the lowered component source (a malformed plan lowers to genuinely-failing code),
 * not on a synthetic marker. This predicate simply reports whether the legacy probe prop is present.
 */
export function planIsMarkedBad(plan: RenderPlan): boolean {
  const ir = plan.ir;
  if (!ir || typeof ir !== "object") return false;
  const props = (ir as { props?: Record<string, unknown> }).props;
  return Boolean(props && props["__forceHeal"]);
}

/**
 * Derive the codegen SOURCE the heal loop transpiles → §58-gates → sandbox-loads from a synthesized
 * plan. This runs the REAL IR→TSX lowering ({@link lowerPlanToTsx}): a well-formed plan becomes a
 * compilable `react/jsx-runtime` component the seams operate on as genuine code. A MALFORMED plan makes
 * the lowering THROW; we then emit source that GENUINELY fails the transpile stage (a syntactically
 * broken module carrying the exact lowering diagnostic), so the heal loop re-runs on a real compile
 * failure — never a synthetic marker. Deterministic for a fixed plan (NFR-001).
 */
export function codegenSourceFor(plan: RenderPlan): string {
  try {
    return lowerPlanToTsx(plan.ir);
  } catch (err) {
    // A malformed IR cannot be lowered to valid component code. Emit source that REALLY fails the
    // transpile seam — an unterminated declaration whose error message carries the lowering reason — so
    // the §9.3 loop re-prompts on a genuine `transpile` CompileError (FR-002), not a fabricated probe.
    return failingSourceFor(err);
  }
}

/**
 * Build source that deterministically FAILS the transpile stage, carrying the lowering diagnostic in a
 * comment for observability. The trailing unterminated template literal is a real syntax error every
 * supported transpile backend (oxc-transform / typescript / ts-strip) surfaces — so the first attempt
 * fails for a genuine reason the loop re-prompts with.
 */
function failingSourceFor(err: unknown): string {
  const reason = err instanceof CodegenLoweringError
    ? `${err.message} (at ${err.path})`
    // DEFENSE-IN-DEPTH (unreachable): the ONLY caller {@link codegenSourceFor} forwards an `err` thrown
    // by {@link lowerPlanToTsx}, which throws ONLY a typed {@link CodegenLoweringError} (asserted above).
    // No real input makes the lowering throw a bare Error / non-Error, so these arms never run; kept so a
    // future non-typed throw still yields a readable diagnostic rather than `[object Object]`.
    /* v8 ignore next 3 */
    : err instanceof Error
      ? err.message
      : String(err);
  const safeReason = reason.replace(/[`$\\]/g, " ").replace(/\r?\n/g, " ");
  // `export const Component = \`...` opens a template literal that is never closed → a real, located
  // transpile error. The reason rides in a comment above it so the diagnostic is human-readable.
  return [
    `// codegen lowering failed: ${safeReason}`,
    "export const Component = `unlowerable-plan:",
  ].join("\n");
}

/** Derive the §9.3 Tier3Intent from the request route (a stable id for the codegen request). */
export function intentForRequest(request: RenderRequest): Tier3Intent {
  return { id: request.route };
}

/**
 * Run the Tier-3 CODEGEN heal loop for a synthesized plan on the live miss path (§9.3). Builds the
 * default creds-free seams, the dual-bounded HealContext, and drives `synthesizeWithHeal`. Returns the
 * loop OUTCOME (`first-pass` | `healed` | `fallback`) so the caller can observe that the loop ran and
 * re-ran. NEVER throws on a generation failure — the controller falls back (FR-007, NFR-001).
 *
 * @param agent the boot-resolved AgentProvider (the regenerate seam bridges onto it, §75.3)
 * @param request the resolved RenderRequest the codegen serves
 * @param plan the plan the streamed synthesis produced (its source is the first-attempt input)
 * @param opts OPTIONAL bounds + seam overrides; defaults keep the bridge inert + creds-free
 */
export async function runCodegenHeal(
  agent: AgentProvider,
  request: RenderRequest,
  plan: RenderPlan,
  opts: CodegenHealOptions = {},
): Promise<HealOutcome> {
  const firstSource = codegenSourceFor(plan);
  const deps = createDefaultHealDeps(agent, request, firstSource, opts);
  const controller = createHealController(deps);

  const ctx: HealContext = {
    budget: {
      maxAttempts: opts.maxAttempts ?? DEFAULT_HEAL_ATTEMPTS,
      requestBudget: opts.requestBudget ?? looseRequestBudget(),
    },
    // Honor the operator-configurable escalation (FR-005a): the declarative `synthesis.escalation`
    // config a deployment threads (or an explicit `policy`) now reaches the live loop instead of the
    // hardcoded default. Absent both ⇒ DEFAULT_ESCALATION (temperature-only, reproducible — FR-005).
    policy: resolveEscalationPolicy(opts),
    profile: DEFAULT_HEAL_PROFILE,
    seed: String(request.seed),
    routeId: request.route,
  };

  return synthesizeWithHeal(controller, intentForRequest(request), ctx);
}
