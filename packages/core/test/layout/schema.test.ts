/**
 * T018 — vendored `ever.yml layout:` JSON-Schema validation
 * (036-agent-layout-recognition; native, generic phrasing).
 * @ever-zero/core · packages/core/test/layout/schema.test.ts
 *
 * The vendored schema (a byte-faithful copy of the authoritative spec file
 * docs/specs/036-agent-layout-recognition/contracts/agent-layout-recognition.schema.json) is the
 * runtime-validated shape of the `layout:` override map. This suite is dependency-light + offline:
 * it asserts the schema's load-bearing structure (the generic-native convention enum, the optional
 * additive `layout:` block, the per-concept exclusive/union value shapes, and the additive empty
 * example) WITHOUT pulling a runtime validator into IO-free @ever-zero/core. The exported
 * `layoutSchema` const and `layoutSchemaJson` raw string are the surface downstream hosts validate
 * against with their own validator (ajv/zod) host-side.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { layoutSchema, layoutSchemaJson } from "../../src/onramp/layout/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SPEC_SCHEMA = join(
  HERE,
  "..",
  "..",
  "..",
  "..",
  "docs",
  "specs",
  "036-agent-layout-recognition",
  "contracts",
  "agent-layout-recognition.schema.json",
);

describe("T018 · the vendored layout: schema is faithful to the authoritative spec copy", () => {
  it("the vendored schema JSON is byte-identical to the spec contract file", () => {
    const spec = readFileSync(SPEC_SCHEMA, "utf8").replace(/\r\n/g, "\n").trimEnd();
    const vendored = layoutSchemaJson.replace(/\r\n/g, "\n").trimEnd();
    expect(vendored).toBe(spec);
  });

  it("the parsed schema object equals the parsed spec JSON", () => {
    const spec = JSON.parse(readFileSync(SPEC_SCHEMA, "utf8"));
    expect(layoutSchema).toEqual(spec);
  });
});

describe("T018 · the schema encodes the load-bearing layout: shape", () => {
  it("the top-level block is an object with an optional additive `layout:` key", () => {
    expect(layoutSchema.type).toBe("object");
    expect(layoutSchema.additionalProperties).toBe(false);
    expect(layoutSchema.properties.layout).toBeDefined();
    // No `required` -> omitting the whole block is valid (additive; no-op for existing repos).
    expect(layoutSchema.required).toBeUndefined();
  });

  it("the convention enum is the three generic native names (no product/foreign names)", () => {
    expect(layoutSchema.$defs.convention.enum).toEqual(["ever", "repo-root", "filesystem"]);
  });

  it("each of the ten concepts is an optional key under layout:", () => {
    const props = layoutSchema.properties.layout.properties;
    for (const concept of [
      "instructions",
      "memory",
      "skills",
      "tools",
      "agents",
      "hooks",
      "workflows",
      "knowledge",
      "channels",
      "schedules",
    ]) {
      expect(props[concept], `layout.${concept} present in schema`).toBeDefined();
    }
    expect(layoutSchema.properties.layout.required).toBeUndefined();
    expect(layoutSchema.properties.layout.additionalProperties).toBe(false);
  });

  it("union-capable concepts (skills/knowledge) accept a list; exclusive concepts do not", () => {
    const props = layoutSchema.properties.layout.properties;
    expect(props.skills.$ref).toBe("#/$defs/layoutValueUnion");
    expect(props.knowledge.$ref).toBe("#/$defs/layoutValueUnion");
    expect(props.instructions.$ref).toBe("#/$defs/layoutValueExclusive");
    expect(props.memory.$ref).toBe("#/$defs/layoutValueExclusive");
    // The union value form has an array branch; exclusive resolves to a single-location.
    const union = layoutSchema.$defs.layoutValueUnion;
    expect(union.oneOf.some((b: { type?: string }) => b.type === "array")).toBe(true);
  });

  it("the empty `{}` example is listed (the additive no-op common case)", () => {
    expect(layoutSchema.examples).toContainEqual({});
  });
});
