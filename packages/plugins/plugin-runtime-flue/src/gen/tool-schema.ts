/**
 * @ever-zero/plugin-runtime-flue · gen/tool-schema.ts — the canonical typed-Flue-tool-module schema.
 *
 * Role (044, FR-008): the Standard-Schema the AI tool-codegen path (gen/codegen-tool.ts) pins as the
 *   constrained `outputSchema` so the SAME `AgentProvider.generate` the runtime uses produces a typed
 *   Flue tool MODULE (`{ module: <source> }`) rather than free text — the one place the deterministic
 *   template cannot reach. Lives in `src/` (not only the e2e helper) so the materialize provider and
 *   the suites share ONE shape (no model SDK, no Flue type; NFR-003). Vendor-free + deterministic.
 *
 * Implemented (the end-to-end wiring). Pure data; no model call.
 */

import type { StandardSchema } from "@ever-zero/core";

/** The typed-module value the AI tool path emits: an object carrying the generated module `source`. */
export interface FlueToolModule {
  /** The generated TypeScript module source for the tool (`tools/<n>.ts` body). */
  readonly module: string;
}

/**
 * The canonical typed-Flue-tool-module `StandardSchema`. Validates `{ module: string }` — the shape
 * the constrained AI path fills (the `module` field carries the generated `tools/<n>.ts` source). A
 * value missing a string `module` is an `issues` result so a real `AgentProvider` repairs-or-rejects
 * (never passes free text through). The plugin reuses this for the tool's input/output/tsModule schema
 * (the spec is grounded in the YAML/learned facts, never in this permissive shape).
 */
export const FLUE_TS_MODULE_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-plugin-runtime-flue",
    validate: (value: unknown) => {
      if (
        value !== null &&
        typeof value === "object" &&
        typeof (value as { module?: unknown }).module === "string"
      ) {
        return { value };
      }
      return { issues: [{ message: "expected a string at `module`", path: ["module"] }] };
    },
  },
};
