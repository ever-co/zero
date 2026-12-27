/**
 * T023 — the `ever.yml materialize:`/`runtime:` config: valid default passes; invalids fail.
 * @ever-zero/runtime · packages/runtime/test/materialize-config.test.ts
 *
 * Validates the T006 fixtures against the structural rules of
 * `docs/specs/037-generation-layer/contracts/generation-layer.schema.json`: the valid default
 * `materialize:` block passes; an invalid `eval` mode (golden not in the enum), a non-`always`
 * typecheck, and an inline secret VALUE (must be a NAME) fail. The model credential is referenced by
 * NAME (no inline value, Principle 9).
 *
 * FR-027, Principle 1, Principle 9.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseMaterializeConfig, isMaterializeConfigOk } from "../src/materialize/materialize-config.js";

function load(name: string): unknown {
  const p = fileURLToPath(new URL(`./fixtures/materialize/${name}`, import.meta.url));
  return JSON.parse(readFileSync(p, "utf8"));
}

describe("parseMaterializeConfig (T023 — generation-layer.schema.json rules)", () => {
  it("the valid default materialize: block PASSES and normalizes to a GenerationEverConfig", () => {
    const result = parseMaterializeConfig(load("ever.materialize.valid.json"));
    expect(isMaterializeConfigOk(result)).toBe(true);
    if (!isMaterializeConfigOk(result)) throw new Error(result.error);
    expect(result.config.materialize?.commit).toBe(false);
    expect(result.config.materialize?.seed).toBe(7);
    expect(result.config.materialize?.eval?.golden).toBe("on-commit");
    // secrets carry the NAME, not a value.
    expect(result.config.secrets?.model).toBe("MODEL_API_KEY");
  });

  it("a native config (no runtime key) is valid — generation is dormant", () => {
    const result = parseMaterializeConfig({ brand: { voice: "friendly" } });
    expect(isMaterializeConfigOk(result)).toBe(true);
    if (!isMaterializeConfigOk(result)) throw new Error(result.error);
    expect(result.config.runtime).toBeUndefined();
  });

  it("an invalid eval mode (golden = 'sometimes') FAILS", () => {
    const result = parseMaterializeConfig(load("ever.materialize.invalid-eval-mode.json"));
    expect(isMaterializeConfigOk(result)).toBe(false);
  });

  it("a non-boolean commit FAILS", () => {
    const result = parseMaterializeConfig({ runtime: "a", materialize: { commit: "yes" } });
    expect(isMaterializeConfigOk(result)).toBe(false);
  });

  it("a typecheck other than 'always' FAILS (L1 cannot be silently disabled)", () => {
    const result = parseMaterializeConfig({ runtime: "a", materialize: { eval: { typecheck: "off" } } });
    expect(isMaterializeConfigOk(result)).toBe(false);
  });

  it("an INLINE secret value (not a name) is REJECTED by the by-name rule", () => {
    const result = parseMaterializeConfig(load("ever.materialize.invalid-inline-secret.json"));
    expect(isMaterializeConfigOk(result)).toBe(false);
    if (isMaterializeConfigOk(result)) throw new Error("expected reject");
    expect(result.error).toMatch(/secret/i);
  });

  it("an outDir under .ever/ is rejected (the fact namespace is off-limits)", () => {
    const result = parseMaterializeConfig({ runtime: { target: "a", codegen: { outDir: ".ever/gen" } } });
    expect(isMaterializeConfigOk(result)).toBe(false);
  });
});
