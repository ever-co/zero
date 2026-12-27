/**
 * Stage 6 · Validate (§7 step 6, §13, §55 step 5): schema + faithfulness; repair or safe-template.
 *
 * Validate is the determinism+grounding gate (Constitution P3 + P5). It:
 *   1. schema-checks the plan against the kit schema (Standard-Schema / Zod, owned by feature 004),
 *   2. faithfulness-checks every claim against the grounding snapshot — UNGROUNDED claims are
 *      OMITTED OR DEFERRED, never invented (FR-010, §13), and recorded in `strippedClaims`,
 *   3. sets `action ∈ {serve, repaired, fallback-template}` — RAW output is NEVER served (FR-009).
 *
 * The runtime CALLS validate/heal but does not own the constrained-decode grammar or heal internals
 * (feature 009) — it enforces that the gate is CROSSED and falls back to a safe template otherwise.
 *
 * Grounding: §7 step 6, §13, §55 step 5, FR-009, FR-010, Constitution P3/P5. Nothing invented.
 */

import type { StandardSchemaV1 } from "@standard-schema/spec";
import { asRuntimeError, RuntimeError, ValidationFailedError } from "../errors.js";
import type { GroundingSnapshot, RenderPlan, ValidationResult } from "../types.js";
import type { PipelineContext } from "./context.js";

/** The kit schema the plan's IR is validated against — a Standard Schema (Zod by default). */
export type KitSchema = StandardSchemaV1<unknown, unknown>;

/** A safe fallback plan factory — produces a minimal valid plan when generation can't be served. */
export type SafeTemplateFactory = (ctx: PipelineContext) => RenderPlan;

export interface ValidateDeps {
  /** The kit schema (owned by feature 004; injected at construction, §75.3). Optional in M1. */
  kitSchema?: KitSchema;
  /** A safe template to fall back to when validation cannot be repaired (FR-009). */
  safeTemplate?: SafeTemplateFactory;
}

/**
 * Faithfulness check: every claim's provenance must point at a source in the grounding snapshot.
 * A plan claim with no matching source is UNGROUNDED — stripped (omit-or-defer, FR-010). Returns
 * the surviving plan + the DISTINCT stripped claim ids (a duplicated ungrounded ref is reported
 * once). The input plan is never mutated — a shallow copy with the filtered provenance is returned.
 *
 * @param plan the generated plan whose `provenance` refs are checked against the snapshot
 * @param snapshot the request-scoped grounding snapshot whose source uris define "grounded"
 */
export function checkFaithfulness(
  plan: RenderPlan,
  snapshot: GroundingSnapshot,
): { plan: RenderPlan; strippedClaims: string[] } {
  const grounded = new Set(snapshot.sources.map((s) => s.uri));
  const stripped = new Set<string>();
  const keptProvenance = plan.provenance.filter((ref) => {
    const ok = grounded.has(ref.uri);
    if (!ok) stripped.add(ref.uri);
    return ok;
  });
  return { plan: { ...plan, provenance: keptProvenance }, strippedClaims: [...stripped] };
}

/**
 * Run a Standard Schema validation, returning whether the IR is structurally valid.
 *
 * The Standard Schema contract returns a result carrying `issues` ONLY on failure; a success result
 * either omits `issues` or sets it to `undefined`. `validate` may be sync or async — awaiting handles
 * both, so the gate REJECTS a malformed IR (it surfaces `issues`) regardless of the validator vendor.
 *
 * WIRED PATH (default): `createRuntime` resolves a kit Standard Schema ONCE at boot and threads it in
 * here via `resolveKitSchema` → `withResolvedKitSchema` (runtime.ts; pipeline/kit-schema.ts). So in
 * the assembled runtime `schema` is PRESENT and a structurally-malformed IR (a primitive, an array, or
 * a `type`-less bag) is rejected — never waved through (FR-009). PRECEDENCE: the resolved render
 * engine's OWN advertised `schema` wins, then a deployment's `validate.kitSchema` (feature 004's full
 * json-render catalog), then the conservative `DEFAULT_RENDER_KIT_SCHEMA` — see the RESOLVED SEAM note.
 *
 * NO-SCHEMA PATH (permissive, by design): this branch is reached ONLY when a caller constructs the
 * validate stage with NO kit schema (e.g. an offline/no-kit harness, or a test). There we treat a
 * present, non-null IR as structurally valid (unverified-but-present) so the offline path keeps
 * working — additive, no regression.
 *
 * RESOLVED SEAM (P3 core-renderschema): the boot-resolved render kit CAN now hand the runtime a
 * per-catalog schema to thread instead of the default. The `RenderEngine` contract carries an OPTIONAL
 * `schema?: StandardSchemaV1<unknown>` field (@ever-zero/core lifecycle/index.ts `RenderEngine.schema`;
 * mirrored on the runtime's richer `RenderEngine`, providers.ts) describing the engine's VALID IR.
 * `createRuntime` PREFERS it via `resolveKitSchema` (runtime.ts): the effective kitSchema is
 * `resolvedEngine.schema ?? config.validate.kitSchema ?? DEFAULT_RENDER_KIT_SCHEMA`. So an engine that
 * advertises its own schema (e.g. `@ever-zero/kit-html` exposes a catalog-membership Standard Schema over
 * its IR) drives THIS gate against the kit's richer schema, rejecting a malformed-for-that-kit IR
 * (an off-catalog node the default would wave through). An engine that advertises NONE is unaffected —
 * the conservative-but-REAL `DEFAULT_RENDER_KIT_SCHEMA` still applies (no regression). The schema
 * remains a boot-resolved ENGINE capability, distinct from the per-generation schema on the model's
 * `Output` (`@ever-zero/core` agent/output.ts `OutputPayload.schema`). Either way the gate rejects
 * structurally-invalid IR (§13, §55 step 5, FR-009).
 */
async function schemaCheck(schema: KitSchema | undefined, ir: unknown): Promise<boolean> {
  if (!schema) {
    // No kit schema injected (the explicit no-kit/offline path): treat structure as
    // unverified-but-present so the offline path still serves — see the NO-SCHEMA PATH note above.
    return ir !== undefined && ir !== null;
  }
  const result = await schema["~standard"].validate(ir);
  return !("issues" in result) || result.issues === undefined;
}

/** Build the validate stage. On a hit, the plan was already validated when first generated — skip. */
export function makeValidate(deps: ValidateDeps) {
  return async function validate(ctx: PipelineContext): Promise<PipelineContext> {
    if (ctx.hit) {
      // A cached plan crossed the gate when it was first generated; mark it serve-clean.
      const validation: ValidationResult = { ok: true, schemaValid: true, faithful: true, action: "serve" };
      return { ...ctx, validation };
    }
    if (!ctx.plan || !ctx.snapshot) {
      throw new RuntimeError(
        "validation-failed",
        "Validate ran before a plan + grounding snapshot were present",
        { stage: "validate" },
      );
    }

    try {
      const schemaValid = await schemaCheck(deps.kitSchema, ctx.plan.ir);
      const { plan: faithfulPlan, strippedClaims } = checkFaithfulness(ctx.plan, ctx.snapshot);
      const faithful = strippedClaims.length === 0;

      // The gate: structurally valid + faithful → serve; faithful-after-strip → repaired.
      if (schemaValid) {
        const action: ValidationResult["action"] = faithful ? "serve" : "repaired";
        const validation: ValidationResult = {
          ok: true,
          schemaValid: true,
          faithful,
          action,
        };
        if (strippedClaims.length > 0) validation.strippedClaims = strippedClaims;
        return { ...ctx, plan: faithfulPlan, validation };
      }

      // Not structurally valid → safe-template fallback (NEVER serve raw, FR-009).
      if (deps.safeTemplate) {
        const fallback = deps.safeTemplate(ctx);
        const validation: ValidationResult = {
          ok: true,
          schemaValid: false,
          faithful,
          action: "fallback-template",
        };
        if (strippedClaims.length > 0) validation.strippedClaims = strippedClaims;
        return { ...ctx, plan: fallback, validation };
      }

      // No fallback available → surface a typed failure rather than serve raw output (FR-009).
      throw new ValidationFailedError(
        "Generated plan failed schema validation and no safe template is configured",
        strippedClaims,
      );
    } catch (err) {
      if (err instanceof ValidationFailedError) throw err;
      throw asRuntimeError(err, "validation-failed", "validate");
    }
  };
}
