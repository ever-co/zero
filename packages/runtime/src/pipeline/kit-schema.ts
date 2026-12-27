/**
 * The DEFAULT render-kit schema the validate stage checks a plan's IR against (§13, §55 step 5).
 *
 * The authoritative json-render IR catalog is owned by feature 004. This is the runtime's
 * conservative-but-REAL Standard Schema (Zod) FLOOR: it is used when the resolved render engine
 * advertises NO `schema` of its own and the deployer injects no `validate.kitSchema`, so the validate
 * stage always runs an actual structural check instead of the `ir != null` fallback. It is
 * deliberately PERMISSIVE about node internals (the catalog is feature 004's) but STRICT about the
 * one structural invariant every json-render node carries: a node is an object with a string `type`
 * discriminator. That is enough for the gate to REJECT a plan whose IR is a primitive, an array, or
 * a `type`-less bag — output that must never be projected as if it were a valid plan (FR-009). When a
 * render engine DOES advertise its own richer `RenderEngine.schema` (P3 core-renderschema; e.g.
 * `@ever-zero/kit-html`'s catalog-membership schema), `createRuntime` prefers THAT over this default.
 *
 * Wiring: `createRuntime` binds this as `config.validate.kitSchema` by default (runtime.ts), so the
 * validate stage's `schemaCheck` takes the REAL Standard-Schema path rather than the M0 fallback. A
 * deployment that has feature 004's full catalog schema passes its own `validate.kitSchema` and this
 * default is not used — the injection is additive and overridable.
 *
 * Grounding: §13, §55 step 5, FR-009; validate.ts KitSchema (Standard Schema / Zod). Nothing invented.
 */

import { z } from "zod";
import type { KitSchema } from "./validate.js";

/**
 * A json-render IR node: an object carrying a string `type` discriminator (e.g. "Page", "Section").
 * `props`/`children` are accepted but not deeply constrained here — the full per-component catalog
 * is feature 004's. `.passthrough()` keeps unknown node fields rather than stripping them, so the
 * schema VALIDATES structure without rewriting a plan the model produced.
 */
const RenderKitNodeSchema = z
  .object({
    type: z.string().min(1),
    props: z.record(z.string(), z.unknown()).optional(),
    children: z.array(z.unknown()).optional(),
  })
  .passthrough();

/**
 * The default render-kit schema injected by {@link createRuntime}. Typed as the validate stage's
 * {@link KitSchema} (a `StandardSchemaV1`) — Zod 3.24+ implements the Standard Schema `~standard`
 * interface, so it drops straight into `schemaCheck` with no adapter.
 */
export const DEFAULT_RENDER_KIT_SCHEMA: KitSchema = RenderKitNodeSchema;

/** Re-export the Zod schema for callers that want to compose/extend the default node shape. */
export { RenderKitNodeSchema };
