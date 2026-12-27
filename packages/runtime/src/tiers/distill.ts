/**
 * Distillation (1→2): extract a reusable template from recurring Tier-3 generations (§8).
 *
 * When the SAME intent-shape recurs at Tier-1 (cached-gen) enough times, the runtime distills a
 * template that lets a small model fill it at Tier-2 — cheaper than full synthesis. The template
 * is technology, NOT facts: it is cached OUTSIDE the data repo (Constitution Principle 1); only
 * the traffic SIGNAL is committed.
 *
 * This module owns the distill decision (count → fire), the template id, AND — given a sample plan —
 * the extraction of the reusable template BODY (the structural skeleton + the fillable slots, via
 * `template-body.ts`) and the derivation of the constrained-decode GRAMMAR that bounds the Tier-2
 * fill to the kit (Constitution P3). Distillation never runs on the hot path — it is an
 * across-request promotion (§75.3); the model is never called here (the grammar is derived purely
 * from the schema + body — creds-free).
 *
 * Grounding: §8 ("distills a template"), §10 (pinning), Constitution P1 (tech-not-facts) + P3
 * (constrained decoding). Nothing invented.
 */

import type { StandardSchemaV1 } from "@standard-schema/spec";
import { fnv1a32Base36 } from "../util/hash.js";
import type { DecodeGrammar, DistilledTemplate, RenderPlan, TemplateBody } from "../types.js";
import type { TemplateRegistry } from "./select.js";
import { deriveGrammar, extractTemplateBody } from "./template-body.js";

/** How many recurrences of a shape before we distill (default; tunable per deployment). */
export const DEFAULT_DISTILL_THRESHOLD = 8;

/** Per-shape recurrence counter feeding the distill decision. */
export class DistillTracker {
  /** The resolved threshold (an integer ≥ 1), computed once at construction. */
  private readonly threshold: number;
  private readonly counts = new Map<string, number>();

  /**
   * @param threshold how many recurrences before a shape distills. A non-positive or non-finite
   *   value falls back to {@link DEFAULT_DISTILL_THRESHOLD} (a threshold ≤ 0 could never fire, since
   *   the counter starts at 1).
   */
  constructor(threshold: number = DEFAULT_DISTILL_THRESHOLD) {
    this.threshold =
      Number.isFinite(threshold) && threshold >= 1 ? Math.trunc(threshold) : DEFAULT_DISTILL_THRESHOLD;
  }

  /** Record one more Tier-1 serve of a shape; returns true when it crosses the distill threshold. */
  observe(intentShape: string): boolean {
    const next = (this.counts.get(intentShape) ?? 0) + 1;
    this.counts.set(intentShape, next);
    return next === this.threshold; // fire exactly once, at the crossing
  }

  /** The running recurrence count for a shape (0 if never observed). */
  count(intentShape: string): number {
    return this.counts.get(intentShape) ?? 0;
  }
}

/** Optional inputs that let `distill` extract a REAL body for the recurring shape (§8). */
export interface DistillOptions {
  /**
   * A representative recurring plan (a prior Tier-1/3 generation for this shape) to distill the
   * reusable template BODY from. When given, the template carries the extracted skeleton + slots; the
   * facts are blanked out (Constitution P1) so the body is technology, not data.
   */
  samplePlan?: RenderPlan;
}

/**
 * Build a distilled template for a recurring shape and register it so `selectTier` will pick
 * Tier-2 for the next matching miss. The template is pinned to the current model+kit so a version
 * bump re-invalidates it (§10).
 *
 * When `options.samplePlan` is supplied, the template carries a REAL extracted BODY (the reusable
 * structural skeleton + the fillable slots, §8) — the facts blanked out (Constitution P1). The
 * constrained-decode GRAMMAR is attached separately by {@link distillWithGrammar} (it needs the kit
 * schema + an async schema probe); the binding-only path keeps the synchronous signature existing
 * callers depend on.
 *
 * @param intentShape the recurring request shape this template serves at Tier-2
 * @param versions the model+kit versions to pin the template to (§10)
 * @param registry the registry the selector reads (the distill loop writes here)
 * @param options optional inputs (a sample plan) to extract a real body from
 */
export function distill(
  intentShape: string,
  versions: { modelVersion: string; kitVersion: string },
  registry: TemplateRegistry,
  options: DistillOptions = {},
): DistilledTemplate {
  const template: DistilledTemplate = {
    id: `tpl_${hashShape(intentShape)}`,
    intentShape,
    modelVersion: versions.modelVersion,
    kitVersion: versions.kitVersion,
  };
  if (options.samplePlan) {
    template.body = extractTemplateBody(options.samplePlan);
  }
  registry.register(template);
  return template;
}

/**
 * Distill a template AND derive its constrained-decode grammar from the render-kit schema (§8, P3).
 *
 * The full 1→2 promotion when a kit schema is available: extract the reusable BODY from the recurring
 * plan, then derive the GRAMMAR that bounds a Tier-2 fill to the kit (allowed node types + prop keys
 * + the schema-verified node shape + the typed slots). Creds-free — the grammar is computed from the
 * schema/body, never from a model call. Asynchronous because the schema probe (`deriveGrammar`) may
 * await an async Standard Schema validator.
 *
 * @param intentShape the recurring request shape this template serves at Tier-2
 * @param versions the model+kit versions to pin the template to (§10)
 * @param registry the registry the selector reads
 * @param samplePlan a representative recurring plan to extract the body from (required here)
 * @param kitSchema the OPTIONAL render-kit Standard Schema to bound the grammar to (feature 004 / default)
 */
export async function distillWithGrammar(
  intentShape: string,
  versions: { modelVersion: string; kitVersion: string },
  registry: TemplateRegistry,
  samplePlan: RenderPlan,
  kitSchema?: StandardSchemaV1<unknown, unknown>,
): Promise<DistilledTemplate> {
  const body: TemplateBody = extractTemplateBody(samplePlan);
  const grammar: DecodeGrammar = await deriveGrammar(body, kitSchema);
  const template: DistilledTemplate = {
    id: `tpl_${hashShape(intentShape)}`,
    intentShape,
    modelVersion: versions.modelVersion,
    kitVersion: versions.kitVersion,
    body,
    grammar,
  };
  registry.register(template);
  return template;
}

/**
 * A short, stable id fragment for a shape — deterministic so the same shape always gets the same id.
 * Delegates to the shared FNV-1a base-36 helper (DRY); the output is byte-for-byte identical to the
 * prior inline implementation.
 */
function hashShape(shape: string): string {
  return fnv1a32Base36(shape);
}
