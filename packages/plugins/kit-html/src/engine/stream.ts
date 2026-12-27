/**
 * Incremental streaming parse + heal-on-partial (FR-006, §60).
 *
 * Feature 004-render-ir. The Agent emits the IR progressively. Each chunk is either:
 *   - a partial-object snapshot of the whole plan (AI SDK 6 `Output.object` partial streaming,
 *     Appendix L.2) — the common case, OR
 *   - a JSON-Patch-style delta `{ op, path, value }` (RFC 6902 subset) applied onto the
 *     accumulating plan.
 *
 * We tolerate incompleteness: a half-arrived node renders its known fields and is marked
 * `_partial` so it never blocks siblings (R4). Each yield is a progressively-more-complete
 * `UIPlan` snapshot; the final yield is the healed, complete plan. Heal = mark any node still
 * missing required structure as `_partial` rather than dropping it.
 *
 * Correctness note (research risk "streaming heal"): we yield ONLY when the snapshot has a usable
 * root, and we always carry forward the last good accumulator so a malformed chunk degrades to the
 * previous snapshot instead of flashing broken UI.
 */

import type { Catalog } from "../catalog/catalog.js";
import { isOnCatalog } from "../catalog/catalog.js";
import type { UINode, UIPlan } from "../ir/ir-types.js";
import { isUINode } from "../ir/ir-types.js";

/** A minimal JSON-Patch op (RFC 6902 subset) we accept on the stream. */
interface PatchOp {
  readonly op: "add" | "replace" | "remove";
  readonly path: string; // JSON Pointer, e.g. "/root/children/0/props/title"
  readonly value?: unknown;
}

/**
 * Parse a stream of chunks (partial snapshots or patches) into progressively-complete plans.
 * `catalog` is used only to mark/heal partial nodes — validation proper is a separate pass.
 */
export async function* streamPlan(
  chunks: AsyncIterable<unknown>,
  catalog: Catalog,
): AsyncIterable<UIPlan> {
  let acc: Partial<UIPlan> = {
    catalogId: catalog.id,
    catalogVersion: catalog.version,
  };
  let lastYielded: UIPlan | undefined;

  for await (const chunk of chunks) {
    acc = applyChunk(acc, chunk);
    const healed = healIfRenderable(acc, catalog);
    if (healed) {
      lastYielded = healed;
      yield healed;
    }
  }

  // Final heal pass: ensure the terminal snapshot is emitted even if no chunk advanced it.
  const finalHealed = healIfRenderable(acc, catalog);
  if (finalHealed && finalHealed !== lastYielded) {
    yield finalHealed;
  }
}

/** Merge one chunk (partial snapshot OR patch op) into the accumulator. */
function applyChunk(acc: Partial<UIPlan>, chunk: unknown): Partial<UIPlan> {
  if (isPatchOp(chunk)) {
    return applyPatch(acc, chunk);
  }
  if (chunk && typeof chunk === "object") {
    // Partial snapshot: shallow-merge top-level fields, deep-merge the root node.
    const c = chunk as Partial<UIPlan>;
    return {
      ...acc,
      ...c,
      ...(c.root || acc.root
        ? { root: mergeNode(acc.root, c.root) }
        : {}),
    };
  }
  return acc;
}

/** Deep-merge two (possibly partial) nodes; the incoming node wins field-by-field. */
function mergeNode(
  base: UINode | undefined,
  incoming: UINode | undefined,
): UINode | undefined {
  if (!incoming) return base;
  if (!base) return incoming;
  const children = mergeChildren(base.children, incoming.children);
  return {
    ...base,
    ...incoming,
    props: { ...base.props, ...incoming.props },
    ...(children ? { children } : {}),
  };
}

function mergeChildren(
  base: readonly UINode[] | undefined,
  incoming: readonly UINode[] | undefined,
): readonly UINode[] | undefined {
  if (!incoming) return base;
  if (!base) return incoming;
  const out: UINode[] = [];
  const len = Math.max(base.length, incoming.length);
  for (let i = 0; i < len; i++) {
    const merged = mergeNode(base[i], incoming[i]);
    if (merged) out.push(merged);
  }
  return out;
}

/**
 * If the accumulator has a usable root, return a healed `UIPlan`; otherwise `undefined` (not yet
 * renderable). Healing marks nodes whose component is not yet known/on-catalog as `_partial`.
 */
function healIfRenderable(
  acc: Partial<UIPlan>,
  catalog: Catalog,
): UIPlan | undefined {
  if (!acc.root || !isUINode(acc.root)) return undefined;
  return {
    root: healNode(acc.root, catalog),
    catalogId: acc.catalogId ?? catalog.id,
    catalogVersion: acc.catalogVersion ?? catalog.version,
    ...(acc.meta ? { meta: acc.meta } : {}),
  };
}

function healNode(node: UINode, catalog: Catalog): UINode {
  const onCatalog = isOnCatalog(catalog, node.component);
  const children = node.children?.map((c) => healNode(c, catalog));
  const needsPartial = !onCatalog || node._partial === true;
  return {
    ...node,
    ...(children ? { children } : {}),
    ...(needsPartial ? { _partial: true } : {}),
  };
}

function isPatchOp(value: unknown): value is PatchOp {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as PatchOp).op === "string" &&
    typeof (value as PatchOp).path === "string"
  );
}

/**
 * Apply a single JSON-Patch op onto a plan accumulator (RFC 6902 subset: add/replace/remove).
 * Unknown / unreachable paths are ignored (tolerant streaming) rather than throwing.
 */
function applyPatch(acc: Partial<UIPlan>, op: PatchOp): Partial<UIPlan> {
  const segments = op.path.split("/").filter((s) => s.length > 0).map(decodePointer);
  if (segments.length === 0) {
    return op.op === "remove" ? {} : isPlanLike(op.value) ? { ...acc, ...op.value } : acc;
  }
  const clone: Record<string, unknown> = structuredClone(acc) as Record<string, unknown>;
  const ok = setAtPointer(clone, segments, op);
  return ok ? (clone as Partial<UIPlan>) : acc;
}

/** Pointer segments that must never be written — they alias Object internals (prototype pollution). */
const UNSAFE_SEGMENTS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

function setAtPointer(
  root: Record<string, unknown>,
  segments: string[],
  op: PatchOp,
): boolean {
  // Reject any unsafe segment up front so a malicious patch (e.g. "/__proto__/x") cannot pollute the
  // prototype chain while we auto-vivify containers (tolerant streaming must still be SAFE streaming).
  if (segments.some((seg) => UNSAFE_SEGMENTS.has(seg))) return false;

  let cursor: unknown = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    if (cursor === null || typeof cursor !== "object") return false;
    const next = (cursor as Record<string, unknown>)[seg];
    if (next === undefined) {
      // Auto-vivify a null-prototype container so partial paths can be filled progressively without
      // ever exposing an inherited member as a "filled" field.
      (cursor as Record<string, unknown>)[seg] = Object.create(null);
    }
    cursor = (cursor as Record<string, unknown>)[seg];
  }
  if (cursor === null || typeof cursor !== "object") return false;
  const last = segments[segments.length - 1]!;
  const target = cursor as Record<string, unknown>;
  if (op.op === "remove") {
    delete target[last];
  } else {
    target[last] = op.value;
  }
  return true;
}

function decodePointer(seg: string): string {
  // RFC 6901 unescaping: ~1 → "/", ~0 → "~".
  return seg.replace(/~1/g, "/").replace(/~0/g, "~");
}

function isPlanLike(value: unknown): value is Partial<UIPlan> {
  return typeof value === "object" && value !== null;
}
