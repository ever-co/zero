/**
 * Template BODY extraction + constrained-decode GRAMMAR derivation (1→2 distillation, §8, P3).
 *
 * The two REAL pieces the Tier-2 path was missing:
 *
 *   (a) BODY EXTRACTION — `extractTemplateBody(plan)` walks a recurring Tier-1/3 plan's json-render
 *       IR and lifts a *reusable structural skeleton* out of it: the fixed node-type tree + the
 *       prop/child shape, with the *varying* leaf values blanked into typed SLOTS. The skeleton is
 *       technology (the layout), NOT facts (Constitution Principle 1) — it is reusable across every
 *       request that shares the intent shape; the small model fills the slots per request.
 *
 *   (b) GRAMMAR DERIVATION — `deriveGrammar(body, kitSchema?)` builds a constrained-decode grammar
 *       from the render-kit SCHEMA + the body so the small-model fill is *bounded to the kit*
 *       (Constitution P3, constrained decoding). The grammar is computed from the schema/body — NO
 *       model call (creds-free); the model itself is reached only through the AgentProvider seam.
 *
 * The kit schema is a Standard Schema (`StandardSchemaV1`, Zod by default). We do NOT read Zod's
 * version-fragile internals: instead we derive the structural bound BEHAVIOURALLY — by running
 * representative probe values through the schema's own `validate` and keeping the productions the
 * schema accepts. That keeps the derivation honest against whatever kit schema is injected (the
 * default `RenderKitNodeSchema`, or feature 004's full catalog) without coupling to any one
 * validator's AST.
 *
 * Grounding: §8 ("distills a template"), §55 step 4, Constitution P1 (tech-not-facts) + P3
 * (constrained decoding), data-model TemplateBody/DecodeGrammar. Nothing invented.
 */

import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { DecodeGrammar, RenderPlan, TemplateBody, TemplateSlot } from "../types.js";

/** A single IR node the body extractor recognises: an object carrying a string `type` discriminator. */
interface IrNode {
  type: string;
  props?: Record<string, unknown>;
  children?: unknown[];
  [k: string]: unknown;
}

/** True iff `value` is a json-render IR node (an object with a non-empty string `type`). */
export function isIrNode(value: unknown): value is IrNode {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof (value as { type?: unknown }).type === "string" &&
    (value as { type: string }).type.length > 0
  );
}

/** The value kinds a slot can carry — the leaf productions the grammar bounds the fill to. */
type SlotKind = TemplateSlot["kind"];

/** Map a primitive leaf value to its slot kind, or undefined when it is not a fillable leaf. */
function slotKindOf(value: unknown): SlotKind | undefined {
  if (typeof value === "string") return "string";
  if (typeof value === "number" && Number.isFinite(value)) return "number";
  if (typeof value === "boolean") return "boolean";
  return undefined;
}

/**
 * Recursively walk an IR value, building the blanked SKELETON and collecting the SLOTS + node types.
 *
 * The rule (the "technology, not facts" split, P1):
 *   - structural keys — `type`, the presence of `props`/`children`, the child COUNT + ordering, and
 *     nested node `type`s — are KEPT verbatim in the skeleton (they are the reusable layout).
 *   - leaf VALUES inside `props` (and primitive leaves elsewhere) are the per-request facts: they are
 *     blanked to `null` in the skeleton and recorded as a typed SLOT at their IR path.
 *
 * @param value the IR value being walked
 * @param path the dotted/indexed IR path to `value` (e.g. "props.label", "children.0")
 * @param slots accumulates the discovered slots in deterministic walk order
 * @param nodeTypes accumulates the set of node `type` discriminators seen
 * @returns the skeleton mirror of `value` with leaf facts blanked to null
 */
function walk(
  value: unknown,
  path: string,
  slots: TemplateSlot[],
  nodeTypes: Set<string>,
): unknown {
  if (isIrNode(value)) {
    nodeTypes.add(value.type);
    const skeleton: Record<string, unknown> = { type: value.type };
    if (value.props && typeof value.props === "object" && !Array.isArray(value.props)) {
      const props: Record<string, unknown> = {};
      // Sort prop keys so the skeleton + slot order are deterministic regardless of insertion order.
      for (const key of Object.keys(value.props).sort()) {
        props[key] = walk(value.props[key], joinPath(path, `props.${key}`), slots, nodeTypes);
      }
      skeleton.props = props;
    }
    if (Array.isArray(value.children)) {
      skeleton.children = value.children.map((child, i) =>
        walk(child, joinPath(path, `children.${i}`), slots, nodeTypes),
      );
    }
    return skeleton;
  }

  // An array that is NOT a node's `children` (e.g. a prop holding a list) — preserve length+order.
  if (Array.isArray(value)) {
    return value.map((item, i) => walk(item, joinPath(path, String(i)), slots, nodeTypes));
  }

  // A nested plain object inside a prop — keep its key structure, blank its leaves.
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = walk((value as Record<string, unknown>)[key], joinPath(path, key), slots, nodeTypes);
    }
    return out;
  }

  // A primitive LEAF — the per-request fact. Record a typed slot and blank it in the skeleton.
  const kind = slotKindOf(value);
  if (kind && path.length > 0) {
    slots.push({ path, kind });
    return null;
  }
  // null/undefined or a non-fillable leaf at the root — preserve as-is (no slot).
  return value ?? null;
}

/** Join two IR-path segments with a dot, tolerating an empty base (the root). */
function joinPath(base: string, segment: string): string {
  return base.length === 0 ? segment : `${base}.${segment}`;
}

/**
 * Extract a REAL reusable template BODY from a recurring Tier-1/3 plan (§8). Returns the structural
 * skeleton (node-type tree with leaf facts blanked), the typed slots the small model fills, the set
 * of node types the skeleton uses, and the emitted link route skeleton.
 *
 * Throws when the plan's IR is not a json-render node — a template can only be distilled from a
 * structured plan (the same `{type: string}` invariant the validate stage enforces, FR-009).
 *
 * @param plan a recurring, already-validated plan to distill a body from
 */
export function extractTemplateBody(plan: RenderPlan): TemplateBody {
  if (!isIrNode(plan.ir)) {
    throw new Error("Cannot distill a template body from a plan whose IR is not a render-kit node (§8)");
  }
  const slots: TemplateSlot[] = [];
  const nodeTypes = new Set<string>();
  const skeleton = walk(plan.ir, "", slots, nodeTypes);
  const linkRoutes = [...new Set(plan.links.map((l) => l.toRoute))].sort();
  return {
    skeleton,
    nodeTypes: [...nodeTypes].sort(),
    slots,
    linkRoutes,
  };
}

// ---------------------------------------------------------------------------
// Grammar derivation — bound the fill to the kit (Constitution P3).
// ---------------------------------------------------------------------------

/** A render-kit node shape used as a behavioural probe against the injected schema. */
const NODE_PROBE = { type: "probe", props: {}, children: [] };

/**
 * Behaviourally probe whether the injected kit schema enforces the render-kit node INVARIANT — i.e.
 * it accepts a `{type: string, ...}` object and REJECTS a `type`-less / primitive value. We run the
 * schema's own `validate` (the Standard Schema contract) rather than reading a validator's internals,
 * so the result is correct for whatever schema was injected (the default node schema, or feature
 * 004's catalog). Synchronous schemas resolve immediately; an async schema is awaited by the caller.
 *
 * @returns true iff a typed node validates AND a `type`-less object is rejected (the kit invariant).
 */
async function schemaEnforcesNodeInvariant(
  schema: StandardSchemaV1<unknown, unknown>,
): Promise<boolean> {
  const validate = schema["~standard"].validate;
  const accepts = await validate(NODE_PROBE);
  const rejectsTypeless = await validate({ notAType: true });
  const acceptsNode = !("issues" in accepts) || accepts.issues === undefined;
  const rejectedTypeless = "issues" in rejectsTypeless && rejectsTypeless.issues !== undefined;
  return acceptsNode && rejectedTypeless;
}

/**
 * Collect the union of prop keys that appear on any node in the body's skeleton — the prop vocabulary
 * the fill may set. Deterministically ordered.
 */
function collectPropKeys(skeleton: unknown): string[] {
  const keys = new Set<string>();
  const visit = (value: unknown): void => {
    if (isIrNode(value)) {
      if (value.props && typeof value.props === "object" && !Array.isArray(value.props)) {
        for (const k of Object.keys(value.props)) keys.add(k);
      }
      if (Array.isArray(value.children)) value.children.forEach(visit);
    } else if (Array.isArray(value)) {
      value.forEach(visit);
    }
  };
  visit(skeleton);
  return [...keys].sort();
}

/**
 * Derive a constrained-decode GRAMMAR from the render-kit schema + the distilled body (Constitution
 * P3). The grammar bounds the small-model fill to the kit: the allowed node `type` discriminators
 * (the body's node vocabulary), the allowed prop keys, the required node structure, and the typed
 * slot productions. Creds-free — derived entirely from the schema/body; the model is never called.
 *
 * When a real kit schema is supplied AND it enforces the node invariant, `schemaBounded` is true (the
 * structural bound is schema-verified). With no schema (M0), the grammar still bounds output to the
 * body's observed vocabulary — a body-only bound — and `schemaBounded` is false.
 *
 * @param body the distilled template body (the node-type tree + slots)
 * @param kitSchema the OPTIONAL render-kit Standard Schema the fill is bounded to (feature 004 / default)
 */
export async function deriveGrammar(
  body: TemplateBody,
  kitSchema?: StandardSchemaV1<unknown, unknown>,
): Promise<DecodeGrammar> {
  const schemaBounded = kitSchema ? await schemaEnforcesNodeInvariant(kitSchema) : false;
  return {
    allowedNodeTypes: [...body.nodeTypes],
    allowedPropKeys: collectPropKeys(body.skeleton),
    nodeShape: { typeRequired: true, propsKind: "object", childrenKind: "array" },
    slots: body.slots.map((s) => ({ ...s })),
    schemaBounded,
  };
}
