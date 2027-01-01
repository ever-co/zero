/**
 * output.test.ts — `outputSpecFor` drives the REAL `ai@7` `Output.object`, so it must accept a
 * VALIDATE-ONLY Standard Schema (the vendor-free core alias the kit/console hand it) without the
 * SDK throwing on a missing JSON-Schema converter.
 *
 * REGRESSION (the hosted-console "agent only echoes / errors" bug): the console threads a permissive
 * `DEFAULT_KIT_OUTPUT_SCHEMA` whose `~standard` carries ONLY `{ version, vendor: "ever-cli", validate }`
 * — no `~standard.jsonSchema`. On the ONLINE path `Output.object({ schema })` → AI SDK v7 `asSchema`
 * routes a non-Zod `~standard` schema through `standardSchema()`, whose lazy `get jsonSchema` evaluates
 * `schema["~standard"].jsonSchema.input(...)` → reads `.input` on `undefined` →
 * "Cannot read properties of undefined (reading 'input')". `outputSpecFor` now BRIDGES such a schema
 * through the SDK's `jsonSchema()` helper (delegating structural validation to the kit's `validate`),
 * so the online turn no longer crashes. A real Zod kit schema is unaffected (the `vendor === "zod"`
 * branch never touches `~standard.jsonSchema`).
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { outputSpecFor } from "../src/output.js";
import type { StandardSchemaV1 } from "../src/tokens.js";

/** A permissive, VALIDATE-ONLY Standard Schema — the exact shape the console's DEFAULT_KIT_OUTPUT_SCHEMA
 *  uses (no `~standard.jsonSchema` converter). This is what crashed the live online turn. */
const validateOnlySchema: StandardSchemaV1<unknown, { ok: boolean }> = {
  "~standard": {
    version: 1,
    vendor: "ever-cli",
    validate: (value: unknown) => ({ value: value as { ok: boolean } }),
  },
};

describe("outputSpecFor — validate-only Standard Schema bridge (online-turn regression)", () => {
  it("does NOT throw on a vendor-free, jsonSchema-less Standard Schema (the live crash)", () => {
    // Before the bridge, `Output.object` reading `~standard.jsonSchema.input` threw
    // "Cannot read properties of undefined (reading 'input')" right here.
    expect(() => outputSpecFor(validateOnlySchema)).not.toThrow();
  });

  it("returns a usable AI SDK Output spec for the bridged schema", () => {
    const spec = outputSpecFor(validateOnlySchema);
    expect(spec).toBeDefined();
    expect(typeof spec).toBe("object");
  });

  it("passes a real Zod kit schema straight through (vendor === 'zod', unbridged) without throwing", () => {
    const zodKit = z.object({ type: z.literal("Text"), text: z.string() });
    expect(() =>
      outputSpecFor(zodKit as unknown as StandardSchemaV1<unknown, { type: "Text"; text: string }>),
    ).not.toThrow();
  });

  it("still rejects a missing / non-Standard schema (the FR-004 guard is preserved)", () => {
    expect(() => outputSpecFor(undefined as unknown as StandardSchemaV1<unknown, unknown>)).toThrow(
      /Standard Schema/,
    );
    expect(() => outputSpecFor({} as unknown as StandardSchemaV1<unknown, unknown>)).toThrow(
      /Standard Schema/,
    );
  });
});
