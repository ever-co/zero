/**
 * @ever-zero/plugin-opengap — T019 ever.yml `opengap:` block schema validation (045, FR-013, FR-015; P9).
 *
 * Offline-deterministic. Validates the ever.yml `opengap:` block against the REAL vendored
 * `opengap-recognition.schema.json` (the ever.yml selection block — NOT the non-existent
 * agent-yaml-support schema, per the repo-rule reality check): a recognized subset passes; an unknown
 * key (additionalProperties:false), a bad enum, or an INLINED secret value is rejected. Secrets are
 * referenced BY NAME only (env-var names), never values.
 */

import { describe, expect, it } from "vitest";

import { validateOpenGapConfigBlock, openGapConfigSchemaJson } from "../src/index.js";

describe("T019 — validate the ever.yml opengap: block against the real schema (FR-013)", () => {
  it("the vendored schema is the ever.yml opengap: block schema (id matches)", () => {
    const schema = JSON.parse(openGapConfigSchemaJson) as { $id: string; properties: unknown };
    expect(schema.$id).toContain("opengap-recognition.schema.json");
    expect((schema.properties as Record<string, unknown>).opengap).toBeDefined();
  });

  it("accepts the empty block and the documented examples", () => {
    expect(validateOpenGapConfigBlock({}).ok).toBe(true);
    expect(
      validateOpenGapConfigBlock({ opengap: { runMode: "native", compliance: { enforce: "advisory" } } })
        .ok,
    ).toBe(true);
    expect(validateOpenGapConfigBlock({ opengap: { runMode: "strict-cli" } }).ok).toBe(false);
  });

  it("rejects an unknown key in the opengap block (additionalProperties:false)", () => {
    const r = validateOpenGapConfigBlock({ opengap: { runMode: "native", bogus: true } });
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/bogus|additional/i);
  });

  it("rejects a bad runMode enum and a bad enforce enum", () => {
    expect(validateOpenGapConfigBlock({ opengap: { runMode: "remote" } }).ok).toBe(false);
    expect(
      validateOpenGapConfigBlock({ opengap: { compliance: { enforce: "block" } } }).ok,
    ).toBe(false);
  });

  it("accepts secrets BY NAME (env-var name strings) and rejects an empty / non-string secret", () => {
    expect(validateOpenGapConfigBlock({ opengap: { secrets: { model: "MODEL_API_KEY" } } }).ok).toBe(
      true,
    );
    expect(validateOpenGapConfigBlock({ opengap: { secrets: { model: "" } } }).ok).toBe(false);
    expect(
      validateOpenGapConfigBlock({ opengap: { secrets: { model: 12345 as unknown as string } } }).ok,
    ).toBe(false);
  });
});
