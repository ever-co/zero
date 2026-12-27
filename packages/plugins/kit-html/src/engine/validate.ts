/**
 * Validate an IR plan against its catalog. Off-catalog nodes MUST be rejected (FR-004, R1/R2).
 *
 * Feature 004-render-ir. Consolidated validation rules (data-model.md):
 *   R1 — a `UINode.component` not in `Catalog.components` ⇒ reject ("off-catalog").
 *   R2 — `UINode.props` MUST validate against `ComponentDef.props` (Standard Schema) ⇒ else
 *        reject ("prop-invalid").
 *   R4 — a `_partial` node renders its known fields; it MUST NOT block siblings — so partial
 *        nodes skip prop-completeness validation (they are validated leniently).
 *
 * Standard-Schema `validate` MAY be async. The contract's `validate(plan, catalog)` is sync, so
 * the sync entry validates STRUCTURE + on-catalog membership + any schema that resolves
 * synchronously; a schema that returns a Promise is treated as "deferred" and cleared by
 * {@link validatePlanAsync}. Provide the async entry when your catalog uses async refinements.
 */

import { isSchemaSuccess } from "@ever-zero/core";
import type { Catalog } from "../catalog/catalog.js";
import { getComponentDef, isOnCatalog } from "../catalog/catalog.js";
import type { UINode, UIPlan } from "../ir/ir-types.js";
import { walk } from "../ir/ir-types.js";

/** The discriminated validation outcome (contract `ValidationResult`). */
export type ValidationResult =
  | { readonly ok: true; readonly plan: UIPlan }
  | {
      readonly ok: false;
      readonly reason: "off-catalog" | "prop-invalid" | "structural";
      readonly node?: UINode;
      readonly detail?: string;
    };

/**
 * Synchronous validation (the contract surface). Rejects the first off-catalog or prop-invalid
 * node. Async prop schemas are deferred (see {@link validatePlanAsync}).
 */
export function validatePlan(plan: UIPlan, catalog: Catalog): ValidationResult {
  if (!plan || typeof plan !== "object" || !plan.root) {
    return { ok: false, reason: "structural", detail: "plan has no root node" };
  }

  for (const node of walk(plan.root)) {
    const membership = checkMembership(node, catalog);
    if (membership) return membership;

    // R4: a partial node only renders its known fields — do not reject on incomplete props.
    if (node._partial) continue;

    const def = getComponentDef(catalog, node.component);
    if (!def) continue; // already covered by checkMembership, but narrows the type
    const result = def.props["~standard"].validate(node.props);
    if (result instanceof Promise) continue; // deferred to validatePlanAsync
    if (!isSchemaSuccess(result)) {
      return {
        ok: false,
        reason: "prop-invalid",
        node,
        detail: result.issues.map((i) => i.message).join("; "),
      };
    }
  }

  return { ok: true, plan };
}

/**
 * Async validation: the same rules but awaits every prop schema (supports async refinements).
 * Use when a catalog's prop schemas are async; otherwise the sync entry is sufficient.
 */
export async function validatePlanAsync(
  plan: UIPlan,
  catalog: Catalog,
): Promise<ValidationResult> {
  if (!plan || typeof plan !== "object" || !plan.root) {
    return { ok: false, reason: "structural", detail: "plan has no root node" };
  }

  for (const node of walk(plan.root)) {
    const membership = checkMembership(node, catalog);
    if (membership) return membership;
    if (node._partial) continue;

    const def = getComponentDef(catalog, node.component);
    if (!def) continue;
    const result = await def.props["~standard"].validate(node.props);
    if (!isSchemaSuccess(result)) {
      return {
        ok: false,
        reason: "prop-invalid",
        node,
        detail: result.issues.map((i) => i.message).join("; "),
      };
    }
  }

  return { ok: true, plan };
}

function checkMembership(
  node: UINode,
  catalog: Catalog,
): Extract<ValidationResult, { ok: false }> | undefined {
  if (typeof node.component !== "string") {
    return { ok: false, reason: "structural", node, detail: "node has no component name" };
  }
  if (!isOnCatalog(catalog, node.component)) {
    return {
      ok: false,
      reason: "off-catalog",
      node,
      detail: `component "${node.component}" is not in catalog "${catalog.id}"`,
    };
  }
  return undefined;
}
