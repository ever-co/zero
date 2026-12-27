/**
 * T018 — fixture `layout:` blocks conform to the vendored schema; unknown/secret keys are rejected
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/layout-map-schema.test.ts
 *
 * The vendored `layoutSchema` is the runtime-validated shape of the `layout:` override map. This
 * suite is dependency-light + offline (no ajv/zod pulled into IO-free @ever-zero/core): it checks the
 * fixture override maps' keys against the schema's closed concept-key set + `additionalProperties:
 * false` policy — a valid map (optional concept keys only) passes; an unknown/secret-bearing key is
 * rejected (FR-006, NFR-005; Constitution Principle 9).
 *
 * Offline / deterministic. MUST FAIL until the schema surface is import-resolvable (T005/T034).
 * NOTE: the byte-fidelity of the vendored schema vs the spec copy is covered by schema.test.ts;
 * this file asserts the schema's POLICY against concrete override maps.
 */

import { describe, it, expect } from "vitest";
import { layoutSchema } from "../../src/onramp/layout/index.js";

/** Structural check: every key under `layout:` must be a declared concept key. */
function layoutKeysAreValid(map: Record<string, unknown>): boolean {
  const allowed = new Set(Object.keys(layoutSchema.properties.layout.properties));
  if (layoutSchema.properties.layout.additionalProperties !== false) return false;
  return Object.keys(map).every((k) => allowed.has(k));
}

describe("T018 · the schema's layout: block is additive + closed to the concept keys", () => {
  it("the top-level layout: key is OPTIONAL (omitting it is valid; additive no-op)", () => {
    expect(layoutSchema.required).toBeUndefined();
    expect(layoutSchema.properties.layout.required).toBeUndefined();
  });

  it("a valid fixture map (instructions/knowledge) passes the closed-key policy", () => {
    // layout-override/ever.yml
    expect(layoutKeysAreValid({ instructions: "SOUL.md", knowledge: [".ever/", "knowledge/"] })).toBe(
      true,
    );
  });

  it("a partial fixture map (skills/memory only) passes — keys are independently optional", () => {
    // partial-layout/ever.yml
    expect(layoutKeysAreValid({ skills: "repo-root", memory: "memory/" })).toBe(true);
  });

  it("an unknown key is rejected (additionalProperties: false)", () => {
    expect(layoutKeysAreValid({ made_up: "x" })).toBe(false);
  });

  it("a secret-bearing key is rejected — no secrets in the layout: map (Principle 9)", () => {
    expect(layoutKeysAreValid({ apiKey: "sk-123" })).toBe(false);
  });
});
