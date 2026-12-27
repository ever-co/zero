/**
 * Contract sketch: the structured Output / IR shape the Agent emits into via Output.object.
 *
 * IMPORTANT: This is a SKETCH of the contract boundary between generation and projection.
 * The authoritative grammar is the json-render catalog (Zod via Standard Schema), owned by
 * the render kit (004-render-ir, §58). provider-ai-sdk IMPORTS that schema and passes it to
 * the AI SDK 6 `Output.object` path; it does NOT define the IR.
 *
 * Design refs: Appendix L.2 Table 35 ("AI SDK 6 Output.object + Zod … supports partial
 * streaming of the object"), Appendix L.3 Table 36 (Zod via Standard Schema; json-render IR),
 * §58/§61 (the UI plan / IR), §60 (partial streaming / parse-and-heal), FR-004/FR-005/FR-013.
 */

import { z } from "zod";

/** Per-node interactivity mark — declarative, signal-driven (no client code on default path). */
const InteractivityMark = z.enum(["static", "island"]);

/** A data binding to a grounded fact (provenance preserved — NFR-003). */
const DataBinding = z.object({
  path: z.string(), // binding into the grounded context
  provenance: z.object({ source: z.string(), ref: z.string().optional() }),
});

/**
 * A node in the typed component tree. The concrete component vocabulary is the kit catalog;
 * this is the structural envelope the Agent streams into. Recursive children enable the
 * "render known fields of a half-arrived plan" behavior (§60).
 */
type UiNode = {
  component: string; // a catalog component name (e.g. "JobsBoard")
  props?: Record<string, unknown>;
  bindings?: Array<z.infer<typeof DataBinding>>;
  interactivity?: z.infer<typeof InteractivityMark>;
  children?: UiNode[];
};

const UiNode: z.ZodType<UiNode> = z.lazy(() =>
  z.object({
    component: z.string(),
    props: z.record(z.unknown()).optional(),
    bindings: z.array(DataBinding).optional(),
    interactivity: InteractivityMark.optional(),
    children: z.array(UiNode).optional(),
  })
);

/** The UI plan / render IR — ONE plan, lowered per audience by the RenderEngine (§72.1). */
export const UiPlanIR = z.object({
  root: UiNode,
});

/**
 * The validated Output the Agent terminates in (FR-004). Validated against the KIT's schema
 * before acceptance (FR-005); produced via Output.object, NOT generateObject (FR-013).
 */
export const StructuredOutputSchema = z.object({
  plan: UiPlanIR,
  provenance: z.array(z.object({ source: z.string(), ref: z.string().optional() })),
  meta: z.object({
    kitVersion: z.string(),
    seed: z.string().optional(),
    // ADDITIVE (FR-027, NFR-013): set ONLY by the deterministic OFFLINE provider (src/offline.ts) so a
    // host can label dev/offline output ("NOT for production"); the real AI SDK path never sets it
    // (absent ⇒ prior behavior). Adding an optional field keeps every existing reader source-compatible.
    offline: z.boolean().optional(),
  }),
});

export type UiPlanIRType = z.infer<typeof UiPlanIR>;
export type StructuredOutputType = z.infer<typeof StructuredOutputSchema>;

/**
 * NOTE for implementers: the adapter passes a DeepPartial of this schema down the stream
 * (StreamChunk "partial-object"); the projector parse-and-heals it. The terminal "final"
 * chunk carries the fully validated StructuredOutputSchema instance. On validation failure
 * the bounded repair loop runs; on exhaustion the request is REJECTED, never passed through.
 *
 * AS-BUILT (src/output.ts + src/stream.ts): `outputSpecFor(schema)` binds the IMPORTED kit
 * Standard Schema to the v6 `Output.object({ schema })` path and FAILS LOUD (TypeError) if handed a
 * non-Standard-Schema (missing `~standard`), so a missing schema can never degrade the turn into
 * free-form text (FR-004). The adapter's internal `StructuredOutput { plan, provenance, meta }` is
 * then lowered to the core `Output` (`Untrusted<{ plan, schema }>`) via `toCoreOutput(structured,
 * schema)` before it crosses the public `generate`/`stream` signature — provenance + replay meta live
 * on the internal type + the trace, the core `Output` carries the validated `plan` + the kit `schema`.
 *
 * CREDS-FREE OFFLINE PATH (IMPLEMENTED — FR-024…FR-027, NFR-013): the deterministic `OfflineAgent`
 * (src/offline.ts) produces a schema-VALID instance of this SAME shape WITHOUT a model — it
 * synthesizes the `plan` by an issue-driven fill over the kit schema and runs it through the SAME
 * validate-or-repair boundary (schema-valid or reject). Its lowering (`toOfflineOutput`) ADDITIVELY
 * attaches `meta.offline = true` + an offline provenance marker onto the branded core `Output` so a
 * host can label dev/offline output; the runtime reads only `.plan`, so the extra keys are inert.
 */
