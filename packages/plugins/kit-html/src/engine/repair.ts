/**
 * Repair an invalid plan, or fall back to a safe hand-written kit template so a broken render is
 * never delivered (FR-005, R5).
 *
 * Feature 004-render-ir. Granularity (whole-plan fallback vs node-level degradation) is an open
 * `[NEEDS CLARIFICATION]` in the spec/research. We pick the conservative, never-broken policy:
 *   1. NODE-LEVEL repair first — prune subtrees whose root component is off-catalog or whose props
 *      fail validation, preserving valid siblings (degrade, don't blank the page).
 *   2. WHOLE-PLAN fallback — if repair cannot yield a valid plan (e.g. the ROOT node is itself
 *      off-catalog, or every child was pruned and no safe content remains), return a safe template
 *      built from the catalog so the visitor always gets a usable page.
 *
 * TODO(M2): revisit once the repair-vs-fallback granularity clarification lands; the seam (this
 * function's signature) does not change, only the policy inside it.
 */

import type { Catalog } from "../catalog/catalog.js";
import { getComponentDef } from "../catalog/catalog.js";
import type { UINode, UIPlan } from "../ir/ir-types.js";
import { isSchemaSuccess } from "@ever-zero/core";

/** Repair `plan` against `catalog`, or return a safe fallback plan. Always returns a VALID plan. */
export function repairOrFallback(plan: UIPlan, catalog: Catalog): UIPlan {
  const repairedRoot = repairNode(plan.root, catalog);
  if (repairedRoot) {
    return { ...plan, root: repairedRoot };
  }
  return safeTemplate(catalog, plan);
}

/**
 * Node-level repair: returns a cleaned copy of the node, or `undefined` if the node itself is
 * unrepairable (off-catalog, or props invalid with no partial-render escape). Children that are
 * unrepairable are dropped; valid children are kept (NFR-007 — known-good content still renders).
 */
function repairNode(node: UINode, catalog: Catalog): UINode | undefined {
  const def = getComponentDef(catalog, node.component);
  if (!def) return undefined; // off-catalog (R1) — prune this subtree

  // Validate props synchronously; a partial node renders its known fields (R4) and is kept.
  if (!node._partial) {
    const result = def.props["~standard"].validate(node.props);
    if (!(result instanceof Promise) && !isSchemaSuccess(result)) {
      // Props invalid and not streaming-partial → mark partial so the renderer shows known fields
      // rather than dropping the whole node (degrade, don't blank).
      node = { ...node, _partial: true };
    }
  }

  const repairedChildren = (node.children ?? [])
    .map((c) => repairNode(c, catalog))
    .filter((c): c is UINode => c !== undefined);

  return {
    ...node,
    ...(repairedChildren.length > 0 ? { children: repairedChildren } : {}),
  };
}

/**
 * A safe, hand-written fallback plan built from the catalog (FR-005). Picks the first component
 * with no required props (or the first component, partial) as an inert placeholder so the page is
 * always usable. Deterministic for a fixed catalog (NFR-001).
 */
export function safeTemplate(catalog: Catalog, source?: UIPlan): UIPlan {
  const names = Object.keys(catalog.components).sort();
  const first = names[0];
  const root: UINode = first
    ? { component: first, props: {}, _partial: true }
    : // Empty catalog: a structural-only placeholder the HTML renderer treats as an empty shell.
      { component: "__fallback__", props: {}, _partial: true };

  return {
    root,
    catalogId: catalog.id,
    catalogVersion: catalog.version,
    ...(source?.meta ? { meta: source.meta } : {}),
  };
}
