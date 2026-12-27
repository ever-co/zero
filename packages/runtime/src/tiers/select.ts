/**
 * The deterministic on-miss tier selection (§55 step 4: cheapest viable).
 *
 * Tier-0/1 are NOT chosen here — they are cache/warm outcomes served BEFORE selection is
 * reached (§8). On a miss the runtime picks the cheapest viable tier: Tier-2 if a distilled
 * template fits the intent shape, else Tier-3.
 *
 * INVARIANT: returns TemplateFill iff a distilled template fits the intent shape, else Synthesis.
 *
 * Grounding: §8 (Figure 4/5, Table 3), §55 step 4, §75.3. Nothing invented.
 */

import type { DistilledTemplate, TierDecision } from "../types.js";
import { RenderTier } from "../types.js";

/**
 * A registry of distilled templates keyed by intent-shape. Templates are cached OUTSIDE the data
 * repo (they are technology, not facts — Constitution Principle 1). The distill loop (distill.ts)
 * writes here; selection reads here.
 */
export class TemplateRegistry {
  private readonly byShape = new Map<string, DistilledTemplate>();

  /** Register (or replace) a distilled template for an intent shape. */
  register(template: DistilledTemplate): void {
    this.byShape.set(template.intentShape, template);
  }

  /**
   * The template registered for `intentShape`, regardless of version pinning — for introspection.
   * Use {@link fit} to get a template that is VALID for the current model+kit (the serving check).
   */
  get(intentShape: string): DistilledTemplate | undefined {
    return this.byShape.get(intentShape);
  }

  /** True iff a template is registered for `intentShape` (ignoring version pinning). */
  has(intentShape: string): boolean {
    return this.byShape.has(intentShape);
  }

  /**
   * Look up a FITTING template for an intent shape, scoped to the current model+kit version. Returns
   * undefined when nothing is registered OR the registered template was distilled under a different
   * model/kit (so a version bump correctly forces re-synthesis — §10 pinning).
   */
  fit(intentShape: string, modelVersion: string, kitVersion: string): DistilledTemplate | undefined {
    const t = this.byShape.get(intentShape);
    // A template is only valid against the model+kit it was distilled under (§10 pinning).
    if (t && t.modelVersion === modelVersion && t.kitVersion === kitVersion) return t;
    return undefined;
  }

  /**
   * Remove templates that no longer match the current model/kit (after a version bump).
   * @returns how many stale templates were pruned.
   */
  prune(modelVersion: string, kitVersion: string): number {
    let removed = 0;
    for (const [shape, t] of this.byShape) {
      if (t.modelVersion !== modelVersion || t.kitVersion !== kitVersion) {
        this.byShape.delete(shape);
        removed++;
      }
    }
    return removed;
  }

  /** Remove every registered template. @returns how many were cleared. */
  clear(): number {
    const n = this.byShape.size;
    this.byShape.clear();
    return n;
  }

  /** A snapshot of all registered templates — for telemetry/introspection (never the live map). */
  entries(): DistilledTemplate[] {
    return [...this.byShape.values()];
  }

  /** The number of registered templates. */
  size(): number {
    return this.byShape.size;
  }
}

/**
 * Select the cheapest viable tier for a miss. Pure + deterministic given (template-fit).
 * INVARIANT: TemplateFill iff a template fits, else Synthesis.
 */
export function selectTier(
  intentShape: string,
  registry: TemplateRegistry,
  versions: { modelVersion: string; kitVersion: string },
): TierDecision {
  const template = registry.fit(intentShape, versions.modelVersion, versions.kitVersion);
  if (template) {
    return { tier: RenderTier.TemplateFill, templateId: template.id, reason: "template-fit" };
  }
  return { tier: RenderTier.Synthesis, reason: "novel" };
}

/**
 * Canonical intent-shape string for tier selection + distillation. The SHAPE is the filter-key
 * SET (not values): "/jobs?team=robotics" and "/jobs?team=design" share a shape and so can share
 * one distilled template (§8 "recurring shape").
 */
export function intentShape(route: string, filterKeys: string[]): string {
  return `${route}::{${[...filterKeys].sort().join(",")}}`;
}
