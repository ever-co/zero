/**
 * Tier-2 · Template-fill (§8, §55 step 4): constrained decode into the component DSL.
 *
 * When a distilled template fits the intent shape, a SMALL model fills it — far cheaper than full
 * synthesis. The model emits into the typed render kit via constrained decoding (Constitution P3);
 * the runtime reaches the model only through the resolved AgentProvider, passing the small-model id
 * the tier-router selected. This handler BINDS the distilled BODY (the reusable skeleton + slots) and
 * the constrained-decode GRAMMAR (derived from the render-kit schema, `template-body.ts`) onto the
 * call, so the small-model fill is bounded to the kit. The grammar is technology derived from the
 * schema — creds-free; the model call itself stays the AgentProvider seam.
 *
 * Grounding: §8 (TemplateFill), §55 step 4, Constitution P3 (constrained decoding). Nothing invented.
 */

import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { InstructionPreamble } from "@ever-zero/core";
import { offload } from "../concurrency/offload.js";
import { collectAgentStream, type AgentProvider } from "../providers.js";
import type { AgentCallOptions } from "../tier-routing/model-routing.js";
import type { DecodeGrammar, DistilledTemplate, RenderPlan, RenderRequest } from "../types.js";
import { deriveGrammar } from "./template-body.js";
import { isOfflineOutput } from "./offline-marker.js";

/** The output of a Tier-2 template-fill: a fully-formed structured plan. */
export interface TemplateFillResult {
  plan: RenderPlan;
  templateId: string;
  /** True when the creds-free OFFLINE provider produced the fill (050 FR-028 `offline-agent`). */
  offline?: boolean;
}

/** Optional per-fill bindings beyond the matched template. */
export interface TemplateFillOptions {
  /**
   * The render-kit schema to derive the constrained-decode grammar from when the matched template
   * carries a BODY but no pre-derived grammar. Bounding the fill to the kit (Constitution P3) without
   * re-distilling. Creds-free — the grammar is computed from the schema, not a model call.
   */
  kitSchema?: StandardSchemaV1<unknown, unknown>;
  /**
   * The kit's Output Standard Schema (owned by 004-render-ir), threaded onto the AgentProvider call as
   * `providerOptions.outputSchema` so the small model's fill is VALIDATED against the kit grammar at the
   * Output boundary (007 FR-004/FR-005/FR-013). A REAL adapter (`@ever-zero/provider-ai-sdk`'s `toAgentTurn`)
   * — and the deterministic creds-free `OfflineAgent` that shares the same validate boundary — THROWS
   * "missing kit outputSchema" when this is absent. OPTIONAL + additive: with no schema the fill still
   * carries the body/grammar/template binding (the prior behaviour), so an in-test stub is unaffected.
   * Distinct from `kitSchema` (which derives the decode GRAMMAR) — though a deployment supplies the same
   * kit schema for both; the runtime binds them from one resolved schema.
   */
  outputSchema?: StandardSchemaV1<unknown, unknown>;
  /**
   * The assembled INSTRUCTION-LAYER preamble (041-agent-instructions; FR-007/FR-014). Threaded onto the
   * AgentProvider call as `providerOptions.instructionPreamble` so the small model's fill is framed by
   * the authored identity/rules/duties + the canonical sink as the leading `<instructions>` block of the
   * prompt (distinct from grounded data — Principle 5). An OPAQUE `{ text, contentHash }` the runtime
   * never interprets (§75.3); the provider reads it. OPTIONAL + additive: ABSENT ⇒ no `instructionPreamble`
   * binding (the prior call shape), so an in-test stub / a greenfield repo is unaffected (FR-010).
   */
  instructionPreamble?: InstructionPreamble;
}

/**
 * Fill a distilled template for a request with a small model. Returns the structured plan (no
 * streaming tee at Tier-2 — fills are fast and bounded by the schema, §8 ~50–400 ms).
 *
 * The fill BINDS the distilled BODY (the reusable skeleton + the fillable slots) and the
 * constrained-decode GRAMMAR onto the AgentProvider call (`providerOptions`), so the small model is
 * bounded to the kit (Constitution P3). The grammar comes from the template when it was distilled
 * with one ({@link distillWithGrammar}); otherwise — when the template carries a body and a kit
 * schema is supplied — it is derived here from the schema. With neither, the call still carries the
 * template binding (the prior behaviour), so this is strictly additive.
 *
 * @param agent the boot-resolved AgentProvider (small model selected via `options.model`)
 * @param request the resolved RenderRequest
 * @param template the distilled template the selector matched (may carry a body + grammar)
 * @param options small-model id + deterministic seed
 * @param fillOptions optional per-fill bindings (a kit schema to derive a grammar from)
 */
export async function templateFill(
  agent: AgentProvider,
  request: RenderRequest,
  template: DistilledTemplate,
  options: AgentCallOptions,
  fillOptions: TemplateFillOptions = {},
): Promise<TemplateFillResult> {
  // Bind the distilled body + the constrained-decode grammar. Prefer the grammar the template was
  // distilled with; else derive one from the supplied kit schema + the body (P3). The model is reached
  // ONLY through the AgentProvider — the grammar/body ride along as options so the runtime stays free
  // of the decode internals (§75.3) while the fill is genuinely bounded to the kit.
  const grammar = await resolveGrammar(template, fillOptions.kitSchema);
  const providerOptions: Record<string, unknown> = {
    templateId: template.id,
    intentShape: template.intentShape,
  };
  if (template.body) providerOptions.templateBody = template.body;
  if (grammar) providerOptions.grammar = grammar;
  // Bind the kit's Output schema so the fill ends in a VALIDATED structured Output (007 FR-004/FR-013):
  // a real adapter — and the OfflineAgent that shares its validate boundary — requires it. Additive:
  // absent when no schema is supplied, so the prior binding-only call shape is unchanged.
  if (fillOptions.outputSchema) providerOptions.outputSchema = fillOptions.outputSchema;
  // Bind the 041 instruction-layer preamble (FR-014) so the small model's fill is framed by the
  // authored identity/rules/duties + the canonical sink as the leading <instructions> block. Opaque
  // passthrough — absent when no preamble is supplied, so the prior call shape is unchanged (FR-010).
  if (fillOptions.instructionPreamble) providerOptions.instructionPreamble = fillOptions.instructionPreamble;

  const result = await offload(() =>
    collectAgentStream(agent, request, { ...options, providerOptions }),
  );
  const plan = coercePlan(result);
  return isOfflineOutput(result) ? { plan, templateId: template.id, offline: true } : { plan, templateId: template.id };
}

/**
 * Resolve the constrained-decode grammar to bind: the template's pre-derived grammar if present,
 * else one derived from the body + the supplied kit schema (P3), else undefined (binding-only fill).
 */
async function resolveGrammar(
  template: DistilledTemplate,
  kitSchema?: StandardSchemaV1<unknown, unknown>,
): Promise<DecodeGrammar | undefined> {
  if (template.grammar) return template.grammar;
  if (template.body) return deriveGrammar(template.body, kitSchema);
  return undefined;
}

/**
 * Coerce the AgentProvider's terminal Output into a RenderPlan, with a defensive guard.
 *
 * Accepts either an object that IS a plan (carries an `ir` field) or a wrapper `{ plan }`. Anything
 * else — a primitive, null, or a structureless object — fails CLOSED with the FR-009 message rather
 * than serving an unvalidated/raw value. The shape mirrors `tier3-synthesis.ts#normalize` so the two
 * tier handlers agree on what counts as a structured plan.
 */
function coercePlan(result: unknown): RenderPlan {
  if (result && typeof result === "object") {
    const o = result as Record<string, unknown>;
    if ("ir" in o) return o as unknown as RenderPlan;
    const nested = o["plan"];
    if (nested && typeof nested === "object") return nested as RenderPlan;
  }
  throw new Error("Template-fill produced no structured plan (FR-009)");
}
