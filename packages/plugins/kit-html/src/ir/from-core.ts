/**
 * Bridge: lift @ever-zero/core's abstract, catalog-agnostic `PlanNode` / `Output` into the kit IR.
 *
 * @ever-zero/core keeps the planning unit deliberately catalog-agnostic (`PlanNode { type, props,
 * children }`, §75.3 / D4) so the engine behind `RenderEngineRef` can be swapped without touching
 * core. This kit IS that engine's default; this file is the ONE place we adapt the core shape into
 * the richer kit `UINode`/`UIPlan` (interactivity marks, bindings, partials) the HTML renderer
 * lowers. The mapping is intentionally lossless on the core fields and additive on the kit ones.
 */

import type { Output, OutputPayload, PlanNode } from "@ever-zero/core";
import { unwrap } from "@ever-zero/core";
import type { DataBinding, InteractivityMark, UINode, UIPlan } from "./ir-types.js";

/**
 * Lift one core {@link PlanNode} (`type`/`props`/`children`) into a kit {@link UINode}.
 *
 * Core keeps `PlanNode` catalog-agnostic and only TYPES `type`/`props`/`children` (§75.3 / D4), but
 * the model emits INTO the kit shape: the richer kit marks — `interactivity` (the islands trigger,
 * FR-011), `bindings` (grounded data refs, P5) and `_partial` (streaming incompleteness, FR-006) —
 * ride along structurally on the same node. This bridge MUST carry them through, otherwise the
 * islands path is unreachable for every plan that arrives via the documented core bridge. We read
 * them defensively (validating each mark/binding shape) so the mapping is lossless on real kit data
 * without trusting malformed input.
 */
export function nodeFromCore(node: PlanNode): UINode {
  const extra = node as PlanNode & {
    interactivity?: unknown;
    bindings?: unknown;
    _partial?: unknown;
  };
  const interactivity = coerceInteractivity(extra.interactivity);
  const bindings = coerceBindings(extra.bindings);
  return {
    component: node.type,
    props: isPropsRecord(node.props) ? node.props : {},
    ...(node.children && node.children.length > 0
      ? { children: node.children.map(nodeFromCore) }
      : {}),
    ...(interactivity ? { interactivity } : {}),
    ...(bindings ? { bindings } : {}),
    ...(extra._partial === true ? { _partial: true } : {}),
  };
}

/** The interactivity-mark kinds the kit IR recognizes (mirrors {@link InteractivityMark}). */
const INTERACTIVITY_KINDS: ReadonlySet<string> = new Set(["signal", "event", "state"]);

/**
 * Coerce an incoming `interactivity` value into validated {@link InteractivityMark}s, or `undefined`
 * when nothing maps. Only marks with a recognized `kind` survive; an optional string `action`
 * (referencing an ActionDef for `kind === 'event'`) is preserved. Returns `undefined` for an
 * empty/absent list so the node stays inert (no spurious island hook point).
 */
function coerceInteractivity(value: unknown): readonly InteractivityMark[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const marks: InteractivityMark[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const kind = (raw as { kind?: unknown }).kind;
    if (typeof kind !== "string" || !INTERACTIVITY_KINDS.has(kind)) continue;
    const action = (raw as { action?: unknown }).action;
    marks.push(
      typeof action === "string"
        ? { kind: kind as InteractivityMark["kind"], action }
        : { kind: kind as InteractivityMark["kind"] },
    );
  }
  return marks.length > 0 ? marks : undefined;
}

/**
 * Coerce an incoming `bindings` value into validated {@link DataBinding}s, or `undefined` when none
 * map. A binding is `{ prop, source }` — both required strings (a grounded reference, never a raw
 * model assertion, P5). Malformed entries are skipped.
 */
function coerceBindings(value: unknown): readonly DataBinding[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const bindings: DataBinding[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const prop = (raw as { prop?: unknown }).prop;
    const source = (raw as { source?: unknown }).source;
    if (typeof prop === "string" && typeof source === "string") {
      bindings.push({ prop, source });
    }
  }
  return bindings.length > 0 ? bindings : undefined;
}

/**
 * Lift a core {@link OutputPayload} (or a branded {@link Output}) into a kit {@link UIPlan}.
 *
 * Catalog coordinates are not present on the abstract core payload, so the caller supplies them
 * (they come from the resolved kit / catalog at the call site). `Output` is `Untrusted<>` by
 * construction — it is unwrapped here only to read its shape; validation + the policy gate still
 * run downstream before anything renders (NFR-007).
 */
export function planFromCore(
  output: Output | OutputPayload,
  coords: { catalogId: string; catalogVersion: string },
): UIPlan {
  // `Untrusted<T>` is structurally `T`; `unwrap` is an identity that strips only the brand. A bare
  // `OutputPayload` is accepted directly. Either way we read the payload's shape only — no execution.
  const payload: OutputPayload = unwrap(output as Output);
  return {
    root: nodeFromCore(payload.plan),
    catalogId: coords.catalogId,
    catalogVersion: coords.catalogVersion,
  };
}

function isPropsRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
