/**
 * The framework-neutral renderer seam (Phase 3 of the UI multi-target plan).
 *
 * A {@link ComponentMap} maps each IR {@link NodeKind} to a host-supplied component factory, and
 * {@link renderNodeWith} performs the single, pure `(IR, ComponentMap<E>) → E` walk that every
 * concrete renderer reuses. The walk is generic over the element type `E`, so the React renderer
 * (`ReactNode`), the Solid renderer (`JSX.Element`), and tests (`string`) all share ONE traversal —
 * the renderers differ only in their component map, never in the tree-walking logic.
 *
 * Container recursion is delegated to {@link childNodesOf} (the catalog's single source of truth for
 * which kinds nest), so the seam stays correct as the IR union evolves additively. Unknown kinds are
 * routed to `map.fallback` and never throw — an unrecognised node is dropped, not fatal. The one
 * hard invariant enforced here is Principle 6 (no isolation frames): {@link assertNoIframe} guards
 * every node at entry, so a smuggled `iframe` node anywhere in the tree throws.
 */

import {
  assertNoIframe,
  childNodesOf,
  type DashboardNode,
  type NodeKind,
} from './kit/catalog.js';

/**
 * A host-injectable mapping from IR node kind → an `E`-producing factory. Each entry receives the
 * typed node plus its already-rendered children (`E[]`). The map is partial over the known kinds;
 * any kind without an entry (and any unknown kind) is handled by the required `fallback`.
 *
 * Generic over the produced element type `E` so the same shape serves React, Solid, and string
 * tests. The renderers supply a default map (the shared `cva` primitives) and let hosts override.
 */
export type ComponentMap<E> = {
  readonly [K in NodeKind]?: (node: Extract<DashboardNode, { kind: K }>, children: E[]) => E;
} & {
  /** Handles known kinds the map omits AND unrecognised kinds (dropped, never thrown). */
  readonly fallback: (node: DashboardNode) => E;
};

/**
 * Lower a single IR node to `E` using the injected {@link ComponentMap}. Renders the node's children
 * first (depth-first, via {@link childNodesOf}) and passes them to the kind's factory; falls back to
 * `map.fallback` for any kind the map omits or does not recognise.
 *
 * Guards Principle 6 at entry: an `iframe` node anywhere in the (sub)tree throws before any factory
 * runs. Pure and synchronous — no side effects, deterministic for a given `(node, map)`.
 */
export function renderNodeWith<E>(node: DashboardNode, map: ComponentMap<E>): E {
  assertNoIframe([node]);
  const children = childNodesOf(node).map((child) => renderNodeWith(child, map));
  const render = map[node.kind] as
    | ((n: DashboardNode, kids: E[]) => E)
    | undefined;
  if (render) return render(node, children);
  return map.fallback(node);
}
