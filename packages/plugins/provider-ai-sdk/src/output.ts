/**
 * @ever-zero/provider-ai-sdk · output.ts — the structured-Output path via AI SDK v6 `Output.object`
 * (FR-004, FR-013, data-model §3, contracts/output-schema.ts).
 *
 * The turn ends in a typed UI plan / IR — never free-form markup (FR-004) — produced through the
 * v6 `Output.object` entry, NEVER the deprecated `generateObject` (FR-013; verified against the
 * v6 docs: "generateObject is deprecated; use generateText/streamText with `output:
 * Output.object({ schema })`").
 *
 * The Output GRAMMAR (the json-render catalog) is OWNED by the render kit (004-render-ir) and
 * IMPORTED as `req.outputSchema` — a Standard Schema. This adapter owns the PATH, not the IR.
 * A kit version bump flows through with no adapter edit (T033 seam).
 */

import { Output, jsonSchema } from "ai";
import type { FlexibleSchema } from "ai";
import type { StandardSchemaV1 } from "./tokens.js";
import type { Provenance } from "./safety.js";

/**
 * The validated terminal Output: the json-render UI plan / IR plus the provenance of every fact
 * it drew on and the replay meta (data-model §3). `TPlan` is the kit's plan type (imported).
 */
export interface StructuredOutput<TPlan = unknown> {
  /** The typed UI plan / render IR (shape owned by the render kit catalog). */
  plan: TPlan;
  /** Lineage of every asserted fact (NFR-003, Principle 5). */
  provenance: ReadonlyArray<Provenance>;
  /**
   * Replay keys (§10): kit version, optional determinism seed, and an OPTIONAL `offline` flag.
   * `offline` is set (additively) only by the deterministic OFFLINE provider so a host can clearly
   * label the result dev/offline (NOT production); the real AI SDK path never sets it (absent ⇒ the
   * prior, current behavior). Adding an optional field keeps every existing reader source-compatible.
   */
  meta: { kitVersion: string; seed?: string; offline?: boolean };
}

/**
 * Build the AI SDK v6 `output` spec from the imported kit schema. We pass the kit's Standard
 * Schema straight to `Output.object({ schema })` — the v6 path accepts a Standard-Schema-shaped
 * validator (Zod exposes `~standard`), so the kit's Zod catalog binds without a re-declared copy.
 *
 * Vendor-vs-core seam (FR-002, T033): v6 types `schema` as `FlexibleSchema<OBJECT>`, whose
 *   Standard-Schema member is `StandardSchemaV1 & StandardJSONSchemaV1` — i.e. it additionally
 *   demands the `~standard.jsonSchema` converter. The kit hands the vendor-FREE `StandardSchemaV1`
 *   alias (core declares ONLY `~standard.validate`, never coupling to a validator), so it isn't
 *   structurally assignable to that richer vendor type even though the RUNTIME object is identical
 *   (a real Zod v4 schema carries both members; the SDK reads them at runtime). We bridge with a
 *   single cast to the precise `FlexibleSchema<TPlan>` parameter type — narrower and more honest
 *   than the previous `as never`, and it PRESERVES the `TPlan` binding so the result is
 *   `Output<TPlan, …>` (not `Output<unknown, …>`). The cast is the one localized spot where the
 *   vendor generic and the core alias meet; no vendor type leaks across this function's signature.
 */
export function outputSpecFor<TPlan>(
  outputSchema: StandardSchemaV1<unknown, TPlan>,
): ReturnType<typeof Output.object<TPlan>> {
  // Guard the one invariant `Output.object` can't express: a missing schema would silently turn the
  // turn into free-form text (violating FR-004). Fail loud with an actionable message instead.
  if (outputSchema == null || typeof (outputSchema as { ["~standard"]?: unknown })["~standard"] !== "object") {
    throw new TypeError(
      "provider-ai-sdk: outputSpecFor requires a Standard Schema (the kit Output catalog exposing `~standard`) — the turn must end in a validated structured Output (FR-004)",
    );
  }
  // BRIDGE a VALIDATE-ONLY Standard Schema so `Output.object` never throws on a missing JSON-Schema
  // converter. AI SDK v6's `asSchema` routes a non-Zod `~standard` schema through `standardSchema()`,
  // whose lazy `get jsonSchema` evaluates `schema["~standard"].jsonSchema.input(...)` — so a schema
  // whose `~standard` carries only `validate` (the vendor-FREE core alias, e.g. the console's
  // permissive DEFAULT_KIT_OUTPUT_SCHEMA) makes the SDK read `.input` on `undefined` →
  // "Cannot read properties of undefined (reading 'input')" the moment a real (online) model turn
  // calls `Output.object`. Real Zod kit schemas are UNAFFECTED: `asSchema` takes the `vendor === "zod"`
  // branch, which never touches `~standard.jsonSchema`. So we bridge ONLY a non-Zod Standard Schema
  // that lacks the converter: wrap it via the SDK's `jsonSchema()` helper (a permissive object schema
  // the model targets) while delegating structural validation to the kit's own `~standard.validate`
  // (Principle 3 — the kit stays the validator). Additive + a no-op for Zod and for any Standard Schema
  // that DOES expose `~standard.jsonSchema`, so no existing kit/credentialed behavior changes.
  const standard = (
    outputSchema as {
      ["~standard"]?: {
        readonly vendor?: string;
        readonly jsonSchema?: unknown;
        readonly validate?: (value: unknown) => unknown;
      };
    }
  )["~standard"];
  const needsJsonSchemaBridge =
    standard !== undefined &&
    standard.vendor !== "zod" &&
    standard.jsonSchema == null &&
    typeof standard.validate === "function";

  const schemaForSdk: FlexibleSchema<TPlan> = needsJsonSchemaBridge
    ? jsonSchema<TPlan>(
        // STRICT-VALID render-IR `Text` node — NOT an open `{ additionalProperties: true }` object.
        // The online path sends this as a `json_schema` response_format under STRICT structured outputs
        // (gateway.ts `supportsStructuredOutputs: true`), and OpenAI / OpenRouter→OpenAI REJECT an open
        // object with HTTP 400 "Invalid schema for response_format: 'additionalProperties' is required
        // to be supplied and to be false" — so a permissive `additionalProperties: true` bridge made
        // every live structured turn fail (caught by apps/e2e e-f-console-live-tool-turn.live.test). We
        // instead describe the canonical minimal node the console's OWN projection reads
        // (`output-projection.ts` collectPlanText lifts `props.text`/`props.title`): every object is
        // CLOSED (`additionalProperties: false`) with all keys `required`, which strict mode demands.
        // The kit's permissive `validate()` (below) stays the real structural check (Principle 3 — the
        // kit owns validation), so a model returning this shape passes and projects to a real answer; the
        // OFFLINE floor never reaches `outputSpecFor`, so its creds-free synthesis is unchanged.
        {
          type: "object",
          additionalProperties: false,
          properties: {
            type: { type: "string", enum: ["Text"], description: "the render-IR node type" },
            props: {
              type: "object",
              additionalProperties: false,
              properties: {
                text: {
                  type: "string",
                  description: "the assistant's answer / filed fact, as one or two plain sentences",
                },
                title: { type: "string", description: "a short title for the answer" },
              },
              required: ["text", "title"],
            },
          },
          required: ["type", "props"],
        },
        {
          validate: async (value: unknown) => {
            const result = (await standard!.validate!(value)) as {
              value?: TPlan;
              issues?: unknown;
            };
            return result.issues === undefined
              ? { success: true as const, value: result.value as TPlan }
              : {
                  success: false as const,
                  error: new TypeError(
                    "provider-ai-sdk: output failed the kit Standard-Schema validation (Principle 3)",
                  ),
                };
          },
        },
      )
    : // The kit schema satisfies the SDK's Standard-Schema contract at runtime; cast to the precise
      // `FlexibleSchema<TPlan>` parameter type (vendor-free alias ⇒ vendor generic) to bind `OBJECT=TPlan`.
      (outputSchema as unknown as FlexibleSchema<TPlan>);

  return Output.object({ schema: schemaForSdk });
}

/**
 * Assemble the terminal {@link StructuredOutput} from a validated plan + collected provenance. The
 * OPTIONAL `offline` flag (set only by the deterministic offline provider) is stamped on `meta`
 * additively so a host can label dev/offline output; when omitted, `meta.offline` is absent and the
 * result is byte-identical to the prior behavior (the real AI SDK path passes nothing here).
 */
export function makeStructuredOutput<TPlan>(args: {
  plan: TPlan;
  provenance: ReadonlyArray<Provenance>;
  kitVersion: string;
  seed?: string;
  offline?: boolean;
}): StructuredOutput<TPlan> {
  return {
    plan: args.plan,
    provenance: args.provenance,
    meta: {
      kitVersion: args.kitVersion,
      ...(args.seed !== undefined ? { seed: args.seed } : {}),
      ...(args.offline ? { offline: true } : {}),
    },
  };
}
