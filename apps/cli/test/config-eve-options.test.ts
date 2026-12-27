/**
 * T035 — the ever.yml `eve:` options block → kernel `pluginOptions` (host-side; the kernel never opens
 * ever.yml — Principle 1).
 *
 * The HOST (apps/cli) parses ever.yml and threads the OPTIONAL top-level `eve:` block to the kernel as
 * per-plugin options keyed by the Eve runtime plugin name, so the options reach `EveRuntime` at boot via
 * `RuntimeCtx.options` (035 selection picks the runtime by token; this only CARRIES its options). The
 * kernel still never opens ever.yml. Asserts:
 *   - no `eve:` block ⇒ NO pluginOptions entry (native/other runtimes are unaffected — strictly additive);
 *   - an `eve:` block ⇒ `pluginOptions["@ever-zero/plugin-runtime-eve"]` carries it verbatim (data, not code);
 *   - the carry is by-VALUE for plain options (mode/sandbox/codegen) and by-NAME for secrets (the block
 *     never holds a literal secret — Principle 9; the runtime's own parseEveConfig validates the shape);
 *   - `runtime: eve` + an `eve:` block compose: the selection picks the runtime, the options ride along.
 *
 * RED first (TDD): drives `eveOptionsFromEverYml` + `pluginOptionsFromEverYml`
 * (apps/cli/src/config/eve-options.ts) before they exist. Creds-free + offline-deterministic (pure
 * parse; no kernel boot, no network).
 */

import { describe, expect, it } from "vitest";
import {
  eveOptionsFromEverYml,
  pluginOptionsFromEverYml,
  EVE_PLUGIN_NAME,
} from "../src/config/eve-options.js";

describe("eveOptionsFromEverYml — extract the ever.yml `eve:` block (host → kernel options)", () => {
  it("returns undefined when no `eve:` block is present (additive; native unaffected)", () => {
    expect(eveOptionsFromEverYml({})).toBeUndefined();
    expect(eveOptionsFromEverYml({ runtime: "native" })).toBeUndefined();
    expect(eveOptionsFromEverYml({ brand: { voice: "friendly" } })).toBeUndefined();
  });

  it("extracts a present `eve:` block VERBATIM (data, never code — Principle 1)", () => {
    const block = {
      mode: "subprocess",
      sandbox: "just-bash",
      commit_generated: false,
      eveVersion: "0.11.10",
      codegen: { outDir: ".ever-build/eve" },
    };
    expect(eveOptionsFromEverYml({ runtime: "eve", eve: block })).toEqual(block);
  });

  it("ignores a non-object `eve:` value (a scalar is not an options block)", () => {
    expect(eveOptionsFromEverYml({ eve: "yes" })).toBeUndefined();
    expect(eveOptionsFromEverYml({ eve: 42 })).toBeUndefined();
    expect(eveOptionsFromEverYml({ eve: [1, 2] })).toBeUndefined();
  });
});

describe("pluginOptionsFromEverYml — thread the `eve:` block as per-plugin kernel options", () => {
  it("returns undefined when there is no `eve:` block (no pluginOptions to thread)", () => {
    expect(pluginOptionsFromEverYml({})).toBeUndefined();
    expect(pluginOptionsFromEverYml({ runtime: "native" })).toBeUndefined();
  });

  it("keys the `eve:` block under the Eve runtime plugin name (reaches RuntimeCtx.options at boot)", () => {
    const block = { mode: "attach" };
    const opts = pluginOptionsFromEverYml({ runtime: "eve", eve: block });
    expect(opts).toBeDefined();
    expect(opts?.[EVE_PLUGIN_NAME]).toEqual(block);
    // The plugin name is the canonical @ever-zero/plugin-runtime-eve identity (matches resolve-runtime).
    expect(EVE_PLUGIN_NAME).toBe("@ever-zero/plugin-runtime-eve");
  });

  it("composes with the runtime selection (selection picks the runtime; options ride along)", () => {
    const block = { mode: "subprocess", codegen: { outDir: ".ever-build/eve" } };
    const opts = pluginOptionsFromEverYml({ runtime: "eve", eve: block });
    expect(opts?.[EVE_PLUGIN_NAME]).toEqual(block);
  });
});
