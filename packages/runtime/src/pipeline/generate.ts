/**
 * Stage 5 · Generate (§7 step 5, §8, §55 step 4): MISS only — cheapest viable tier; the ONE model call.
 *
 * Generate runs ONLY when the cache produced no hit. It selects the cheapest viable tier
 * (Tier-2 if a distilled template fits, else Tier-3 synthesis) and makes the SINGLE AgentProvider
 * call, coalesced by single-flight so N identical misses share one generation (§15.1, §76.5). The
 * budget backstop may degrade Tier-3 → cheaper when a cap is breached (§76.5).
 *
 * INVARIANTS:
 *  - never runs on a hit (the conductor skips this stage when ctx.hit is set).
 *  - the AgentProvider is reached only through the boot-resolved token (§75.3) — no vendor import.
 *  - Tier-3 streams (low TTFB) and the conductor tees the stream for stream-and-fill (§10).
 *
 * Grounding: §7 step 5, §8, §55 step 4, §15.1, §75.3, §76.5. Nothing invented.
 */

import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { InstructionPreamble } from "@ever-zero/core";
import { SingleFlight } from "../concurrency/single-flight.js";
import { cacheKey } from "../cache/key.js";
import { asRuntimeError, BudgetExceededError } from "../errors.js";
import type { AgentProvider } from "../providers.js";
import type { ModelRouter } from "../tier-routing/model-routing.js";
import { selectTier, type TemplateRegistry, intentShape } from "../tiers/select.js";
import { templateFill } from "../tiers/tier2-template-fill.js";
import { synthesize, type SynthesisResult } from "../tiers/tier3-synthesis.js";
import type { HealOutcome } from "../tiers/synthesis/contracts.js";
import type { CacheKey, RenderPlan, RenderRequest, RenderTier } from "../types.js";
import { RenderTier as Tier } from "../types.js";
import type { PipelineContext } from "./context.js";

/**
 * The REAL per-request §10 versions the Tier-3 CODEGEN heal seam keys a healed artifact by (§10,
 * §13.1) — the `dataVersion`/`modelVersion`/`kitVersion` the cache stage computed onto the composite
 * {@link CacheKey}. Threaded into {@link GenerateDeps.codegenHeal} so the healed artifact carries its
 * TRUE provenance instead of a placeholder, and never collides with a stale entry across a bump.
 */
export type HealProvenance = Pick<CacheKey, "dataVersion" | "modelVersion" | "kitVersion">;

/** The product of the generate stage: a plan, the served tier, and (for Tier-3) the stream tee. */
export interface GenerateOutput {
  plan: RenderPlan;
  tier: RenderTier;
  /** Present only at Tier-3 — the conductor tees this for stream-and-fill (§10). */
  synthesis?: SynthesisResult;
  /**
   * Present only at Tier-3 (CODEGEN path) — the outcome of the bounded self-healing loop the model's
   * emitted code ran through (§9.3): `first-pass` (cleared on attempt 1), `healed` (re-prompted with
   * the EXACT error and recovered on a later attempt), or `fallback` (exhausted N≈3 / the §25 budget →
   * a safe Tier-2 template, never broken code). Surfaced so the wiring is observable + traceable.
   */
  heal?: HealOutcome;
  /** True when the creds-free OFFLINE provider produced the plan (050 FR-028 `offline-agent`). */
  offline?: boolean;
  /** Wall-clock generation cost in ms. */
  costMs: number;
}

export interface GenerateDeps {
  agent: AgentProvider;
  registry: TemplateRegistry;
  router: ModelRouter;
  singleFlight: SingleFlight<GenerateOutput>;
  versions: { modelVersion: string; kitVersion: string };
  /** Budget guard: returns the max permitted tier (degrade backstop, §76.5). */
  maxTier?: (ctx: PipelineContext) => RenderTier;
  /**
   * The Tier-3 CODEGEN self-healing seam (§9.3). When bound, the generate stage runs the model's
   * emitted code through the BOUNDED heal loop on a Tier-3 miss: it re-prompts with the EXACT
   * transpile/§58/sandbox error and retries (N≈3, then a safe Tier-2 fallback) — never serving broken
   * code (FR-007). Previously `tier3-synthesis.ts` ran a plain `synthesize()` single pass with NO
   * heal loop on this path; binding this seam puts `createHealController`/`synthesizeWithHeal` on the
   * live request path. OPTIONAL: with no seam bound the Tier-3 path is the prior single-pass synthesis
   * (additive — existing callers that do not bind it are unaffected).
   *
   * The OPTIONAL third `provenance` argument carries the REAL per-request §10 versions (the
   * `dataVersion`/`modelVersion`/`kitVersion` the cache stage computed onto `ctx.key`) so the healed
   * artifact the loop caches is keyed by its TRUE provenance, not a placeholder (§10, §13.1). A seam
   * that ignores it keeps the prior behaviour (additive).
   */
  codegenHeal?: (
    request: RenderRequest,
    plan: RenderPlan,
    provenance?: HealProvenance,
  ) => Promise<HealOutcome>;
  /**
   * The render-kit schema the Tier-2 fill derives its constrained-decode GRAMMAR from when a matched
   * template carries a BODY but no pre-derived grammar (Constitution P3). Bounds the small-model fill
   * to the kit. ALSO threaded onto BOTH the Tier-2 and the Tier-3 AgentProvider call as
   * `providerOptions.outputSchema` (007 FR-004/FR-013) so the model's Output is validated against the
   * kit grammar at the Output boundary — a REAL adapter (`@ever-zero/provider-ai-sdk`'s `toAgentTurn`) and
   * the creds-free `OfflineAgent` that shares its validate boundary REQUIRE it (they throw "missing kit
   * outputSchema" otherwise; previously Tier-3 synthesis bound NO schema, so a real/offline provider
   * could not complete on the synthesis path). OPTIONAL — without it the fill still
   * binds the body + template and synthesis carries no schema (additive; in-test stubs are unaffected).
   */
  kitSchema?: StandardSchemaV1<unknown, unknown>;
  /**
   * OPTIONAL sample-plan sink: invoked with the (intent-shape, generated plan) of each MISS so the
   * runtime can keep a representative plan per recurring shape to distill a real template BODY from
   * later (§8). A no-op when unbound (additive — the generate result is unchanged either way).
   */
  recordSample?: (shape: string, plan: RenderPlan) => void;
  /**
   * The assembled INSTRUCTION-LAYER preamble (041-agent-instructions; FR-007/FR-014). When bound,
   * the runtime threads it onto BOTH the Tier-2 templateFill and the Tier-3 synthesize AgentProvider
   * call as `providerOptions.instructionPreamble` so the live Agent prepends the authored
   * identity/rules/duties/framing + the canonical sink as the leading `<instructions>` block of its
   * prompt (distinct from grounded data — Principle 5). It is `{ text, contentHash }`: an opaque
   * passthrough the runtime never interprets (§75.3); the provider reads it. The runtime assembles it
   * ONCE at boot (`createRuntime` config.instructions) so the hot path never re-recognizes/re-folds.
   * OPTIONAL + additive: ABSENT (or an empty-text preamble) ⇒ the call is byte-identical to before, so
   * a greenfield repo with no instruction file pays ZERO cost (FR-010).
   */
  instructionPreamble?: InstructionPreamble;
  /**
   * The AWAITABLE boot-assembly resolver for the layout+readBody preamble path (041 FR-007/FR-008/
   * FR-014). When bound, the generate stage AWAITS it ONCE (cache-once) BEFORE building the first
   * prompt, so the FIRST render deterministically observes the fully-assembled preamble even when the
   * `readBody` filesystem reads resolve asynchronously after `createRuntime` returns (the async-boot
   * RACE fix — a request handled inside the assembly window no longer silently drops the authored
   * identity/rules/duties). It resolves to `undefined` when the assembly produced an empty-text preamble
   * (the greenfield zero-cost case, FR-010) or was disabled. The already-synchronous
   * {@link GenerateDeps.instructionPreamble} path is unaffected (it is only consulted when this resolver
   * is ABSENT), so the pre-assembled `config.instructions.preamble` render stays byte-identical.
   */
  resolveInstructionPreamble?: () => Promise<InstructionPreamble | undefined>;
}

/**
 * Build the generate stage. It is a no-op on a hit (the conductor should not call it, but we guard).
 * On a miss it selects the tier and produces the plan, coalescing identical misses via single-flight.
 */
export function makeGenerate(deps: GenerateDeps) {
  return async function generate(ctx: PipelineContext): Promise<PipelineContext> {
    if (ctx.hit) return ctx; // fast path: never generate on a hit (INVARIANT)
    if (!ctx.request || !ctx.key || !ctx.snapshot) {
      throw asRuntimeError(
        new Error("generate before resolve+ground+cache"),
        "generation-failed",
        "generate",
      );
    }

    const { request, key } = ctx;
    const shape = intentShape(request.route, Object.keys(request.intent.filters ?? {}));

    // Cheapest viable tier (§55 step 4), capped by the budget backstop if a cap is breached.
    const decision = selectTier(shape, deps.registry, deps.versions);
    const ceiling = deps.maxTier?.(ctx) ?? Tier.Synthesis;
    const tier = capTier(decision.tier, ceiling);

    // Coalesce identical misses onto one generation (§15.1) — the flight key IS the cache key.
    const flightKey = cacheKey(key);
    try {
      const out = await deps.singleFlight.run(flightKey, () =>
        // Pass the already-computed shape so runTier does not recompute it (DRY / fewer allocs), plus
        // the per-request §10 key so the Tier-3 heal seam stamps the healed artifact with the REAL
        // data/model/kit versions (§10, §13.1) instead of a placeholder.
        runTier(tier, decision.templateId, shape, request, key, deps),
      );
      // Keep a representative plan per shape so the 1→2 distill loop can extract a REAL template body
      // when the shape recurs (§8). Fire-and-forget; never affects the served result.
      deps.recordSample?.(shape, out.plan);
      // A fresh plan's `degradation` is the runtime's to decide (persist stamps it on the cached copy),
      // never the agent's — drop whatever the model output carried (050 FR-028).
      const { degradation: _agentDegradation, ...freshPlan } = out.plan as typeof out.plan & { degradation?: unknown };
      void _agentDegradation;
      const next: PipelineContext = {
        ...ctx,
        plan: freshPlan,
        tier: out.tier,
        cacheHit: "miss",
        generationCostMs: out.costMs,
      };
      // Carry the Tier-3 tee for the persist stage (stream-and-fill, §10).
      if (out.synthesis) next.synthesis = out.synthesis;
      // Surface the §9.3 CODEGEN heal-loop outcome so the wiring is observable (the loop ran/re-ran).
      if (out.heal) next.heal = out.heal;
      // 050 FR-028: the offline provider answered — a degraded (dev/offline, NOT production) render.
      if (out.offline) next.degradation = [...(ctx.degradation ?? []), "offline-agent"];
      return next;
    } catch (err) {
      if (err instanceof BudgetExceededError) throw err;
      throw asRuntimeError(err, "generation-failed", "generate");
    }
  };
}

/**
 * Cap a selected tier at the budget ceiling — degrade toward cheaper, NEVER escalate (§76.5).
 * Lower numeric tier = cheaper; the ceiling is a MAX cost, so we take the cheaper of the two.
 *
 * @param selected the cheapest viable tier the selector chose
 * @param ceiling the maximum permitted tier from the budget backstop
 */
function capTier(selected: RenderTier, ceiling: RenderTier): RenderTier {
  return selected <= ceiling ? selected : ceiling;
}

/**
 * A monotonic millisecond clock for measuring generation cost. Prefers `performance.now()` (immune
 * to wall-clock adjustments) and falls back to `Date.now()` where it is unavailable.
 */
function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return typeof perf?.now === "function" ? perf.now() : Date.now();
}

/**
 * Run the chosen tier handler, timing the generation cost on a monotonic clock.
 *
 * @param tier the (possibly budget-capped) tier to render at
 * @param templateId the distilled template id when `tier === TemplateFill`, else undefined
 * @param shape the intent shape already computed by the caller (avoids recomputation)
 * @param request the resolved RenderRequest
 * @param key the composite per-request §10 cache key — its real data/model/kit versions key the
 *   Tier-3 healed artifact (§10, §13.1)
 * @param deps the generate-stage dependencies (agent, registry, router, versions)
 */
async function runTier(
  tier: RenderTier,
  templateId: string | undefined,
  shape: string,
  request: RenderRequest,
  key: CacheKey,
  deps: GenerateDeps,
): Promise<GenerateOutput> {
  const start = nowMs();

  // Resolve the 041 instruction-layer preamble BEFORE the first prompt is built (FR-008 determinism).
  // When an AWAITABLE assembly resolver is bound (the layout+readBody boot path), await it ONCE so the
  // FIRST render observes the fully-assembled preamble even when the `readBody` reads settle after
  // `createRuntime` returned (the async-boot RACE fix). The resolver memoizes, so this is a cache-once
  // read — never a per-request re-fold (§75.3). ABSENT resolver ⇒ the already-synchronous pre-assembled
  // `deps.instructionPreamble` holder wins UNCHANGED (byte-identical to before).
  const instructionPreamble = deps.resolveInstructionPreamble
    ? await deps.resolveInstructionPreamble()
    : deps.instructionPreamble;

  if (tier === Tier.TemplateFill) {
    const template = templateId
      ? deps.registry.fit(shape, deps.versions.modelVersion, deps.versions.kitVersion)
      : undefined;
    if (template) {
      const options = deps.router.optionsFor(Tier.TemplateFill, request.seed);
      // Bind the kit schema so a body-bearing template derives + binds the constrained-decode grammar
      // (Constitution P3) — the small-model fill is bounded to the kit, not free-form — AND thread the
      // SAME kit schema as the Output `outputSchema` so the fill ends in a validated Output (007 FR-004/
      // FR-013): a real adapter / the OfflineAgent requires it. Both ride one resolved schema. Additive.
      const filled = await templateFill(deps.agent, request, template, options, {
        ...(deps.kitSchema ? { kitSchema: deps.kitSchema, outputSchema: deps.kitSchema } : {}),
        // The 041 instruction-layer preamble rides onto the fill's AgentProvider call (FR-014) so the
        // live Agent prepends the authored identity/rules/duties as its leading <instructions> block.
        // ABSENT ⇒ omitted ⇒ byte-identical (FR-010). Opaque passthrough — the runtime never reads it.
        ...(instructionPreamble ? { instructionPreamble } : {}),
      });
      return {
        plan: filled.plan,
        tier: Tier.TemplateFill,
        costMs: nowMs() - start,
        ...(filled.offline ? { offline: true } : {}),
      };
    }
    // Template vanished (e.g. version bump pruned it) → fall through to synthesis.
  }

  // Tier-3 synthesis (the default for a novel shape). When the budget backstop CAPPED the tier
  // below Tier-3 but no distilled template exists to serve the cheaper tier, we still must produce a
  // plan — but we honour the cap for MODEL selection: ask the router for the model declared at the
  // capped tier (the §76.5 degrade intent — a breached budget pays for the cheaper model, not the
  // large synthesis model). With no cap, `tier` is Tier.Synthesis, so this resolves to exactly the
  // prior `optionsFor(Synthesis)` call — behaviour is unchanged unless a cap actually breached.
  const modelTier = synthesisModelTier(tier);
  const options = deps.router.optionsFor(modelTier, request.seed);
  // Thread the kit's Output schema onto the Tier-3 synthesis AgentProvider call (007 FR-004/FR-013) the
  // SAME way Tier-2 templateFill does, so the model's streamed Output is validated against the kit
  // grammar at the Output boundary. Previously this path bound NO schema, so a REAL adapter (and the
  // creds-free OfflineAgent that shares the validate boundary) threw "missing kit outputSchema" before
  // any model call (otherwise the synthesis path could not complete). Additive: with no schema bound the call is unchanged.
  const synthesis = await synthesize(deps.agent, request, options, {
    ...(deps.kitSchema ? { outputSchema: deps.kitSchema } : {}),
    // The 041 instruction-layer preamble rides onto the synthesis AgentProvider call (FR-014) the SAME
    // way Tier-2 does, so the live Agent prepends the authored <instructions> block before intent +
    // grounding. ABSENT ⇒ omitted ⇒ byte-identical (FR-010). Opaque passthrough (the runtime never reads it).
    ...(instructionPreamble ? { instructionPreamble } : {}),
  });

  // §9.3 CODEGEN heal loop: run the model's emitted code through the BOUNDED self-healing loop on
  // this Tier-3 miss. The seam re-prompts with the EXACT transpile/§58/sandbox error and retries
  // (N≈3, then a safe Tier-2 fallback) — never serving broken code (FR-007). Previously this path
  // ran ONLY the plain `synthesize()` single pass (no heal loop); the seam now puts the loop on the
  // live request path. INERT when it clears on the first attempt (a `first-pass` outcome) — the
  // streamed render below is unchanged unless the codegen actually needed healing.
  const heal = deps.codegenHeal
    ? await deps.codegenHeal(request, synthesis.plan, {
        // The REAL per-request §10 versions so the healed artifact is keyed by its TRUE provenance
        // (§10, §13.1), never a `dv`/`mv` placeholder — a stale-cache correctness fix.
        dataVersion: key.dataVersion,
        modelVersion: key.modelVersion,
        kitVersion: key.kitVersion,
      })
    : undefined;

  // FR-007 degrade: when the §9.3 heal loop EXHAUSTED and its safe fallback carries a REAL filled
  // Tier-2 plan (the default fallback re-renders at Tier-2 with the offline provider, default-seams.ts
  // `defaultHealFallback`), SERVE that valid-by-construction Tier-2 render instead of the failed Tier-3
  // synthesis — a genuine degrade, not an advisory descriptor. The Tier-3 stream tee is dropped on this
  // path (the served plan is the cheaper tier's). A descriptor-only fallback (no plan) keeps the prior
  // behaviour: the streamed Tier-3 plan is still returned, with the fallback surfaced as `heal` metadata.
  if (heal && heal.kind === "fallback" && heal.fallback.plan) {
    const out: GenerateOutput = {
      plan: heal.fallback.plan as RenderPlan,
      tier: Tier.TemplateFill,
      costMs: nowMs() - start,
      heal,
    };
    return out;
  }

  const out: GenerateOutput = {
    plan: synthesis.plan,
    tier: Tier.Synthesis,
    synthesis,
    costMs: nowMs() - start,
  };
  if (heal) out.heal = heal;
  if (synthesis.offline) out.offline = true;
  return out;
}

/**
 * The tier whose declared MODEL the synthesis fallthrough should request, given a (possibly
 * budget-capped) tier. We never ask for a Tier-0/1 "model" (those are cache/warm outcomes, not model
 * tiers): a cap at or below Tier-1 still selects the small (Tier-2) model — the cheapest model the
 * router declares — while an uncapped Tier-3 selects the large synthesis model (the prior behaviour).
 */
function synthesisModelTier(cappedTier: RenderTier): RenderTier {
  if (cappedTier >= Tier.Synthesis) return Tier.Synthesis; // uncapped → large model (unchanged)
  return Tier.TemplateFill; // a budget cap degrades to the cheapest declared (small) model (§76.5)
}
