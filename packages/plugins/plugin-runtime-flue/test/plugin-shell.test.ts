/**
 * @ever-zero/plugin-runtime-flue · test/plugin-shell.test.ts — T008: the definePlugin shell vs the contract.
 *
 * The default export is the `definePlugin(...)` value the kernel loads. Per the vendored contract +
 *   corrections #2/#3: it PROVIDES against @ever-zero/core's REAL `AgentRuntimeRef` (id
 *   `@ever-zero/core:agent-runtime`, NOT the cosmetic @ever-zero/plugin `ever.runtime` mirror) and mints NO new
 *   token; it ALSO PROVIDES the Flue materialization provider behind `MaterializationProviderRef` (the
 *   @ever-zero/plugin-opengap precedent, so a `runtime: flue` boot binds `booted.materialize`); it taps
 *   `render:setup`; `apply` is opt-in. Crucially it attaches itself WITHOUT editing any @ever-zero/* file —
 *   exactly the @ever-zero/runtime-native + @ever-zero/plugin-opengap precedent.
 *
 * Creds-free + deterministic.
 */

import { describe, expect, it } from "vitest";

import plugin, { PLUGIN_NAME } from "../src/index.js";
import { AgentRuntimeRef } from "@ever-zero/core";
// Imported from @ever-zero/plugin (where the token is minted, exactly as src/index.ts imports it) so the
// `reg.ref === MaterializationProviderRef` identity check is exact.
import { MaterializationProviderRef } from "@ever-zero/plugin";

describe("the definePlugin shell — identity + opt-in", () => {
  it("declares the @ever-zero/plugin-runtime-flue identity", () => {
    expect(plugin.name).toBe("@ever-zero/plugin-runtime-flue");
    expect(plugin.name).toBe(PLUGIN_NAME);
  });

  it("is opt-in: `apply` is a predicate (the plugin contributes nothing unless selected)", () => {
    expect(typeof plugin.apply).toBe("function");
  });
});

describe("provides — the REAL AgentRuntimeRef (035) + MaterializationProviderRef (037); mints no token", () => {
  it("provides the runtime behind AgentRuntimeRef AND the materialization provider behind MaterializationProviderRef", () => {
    expect(plugin.provides).toHaveLength(2);
    const runtimeReg = (plugin.provides ?? []).find((r) => r.ref === AgentRuntimeRef);
    const materializeReg = (plugin.provides ?? []).find((r) => r.ref === MaterializationProviderRef);
    expect(runtimeReg).toBeDefined();
    expect(materializeReg).toBeDefined();
  });

  it("the runtime provide/resolve token is the @ever-zero/core token id, NOT the cosmetic plugin mirror", () => {
    const runtimeReg = (plugin.provides ?? []).find((r) => r.ref === AgentRuntimeRef);
    expect(runtimeReg?.ref.id).toBe("@ever-zero/core:agent-runtime");
  });

  it("both seams are singletons, resolved once at boot (§75.3)", () => {
    const runtimeReg = (plugin.provides ?? []).find((r) => r.ref === AgentRuntimeRef);
    const materializeReg = (plugin.provides ?? []).find((r) => r.ref === MaterializationProviderRef);
    expect(runtimeReg?.lifetime).toBe("singleton");
    expect(materializeReg?.lifetime).toBe("singleton");
  });

  it("both impls are factories over the (agent-injected) plugin context", () => {
    const runtimeReg = (plugin.provides ?? []).find((r) => r.ref === AgentRuntimeRef);
    const materializeReg = (plugin.provides ?? []).find((r) => r.ref === MaterializationProviderRef);
    expect(typeof runtimeReg?.impl).toBe("function");
    expect(typeof materializeReg?.impl).toBe("function");
  });
});

describe("materialization wiring — contributed via provides[MaterializationProviderRef] (CL-1 resolved)", () => {
  it("a `runtime: flue` boot binds the Flue materialization provider as the one winner (the opengap precedent)", () => {
    // CL-1 RESOLVED: resolveMaterialize binds a plugin's MaterializationProviderRef by scanning
    // provides[]; the Flue plugin contributes the SELF-CONTAINED provider there (not via register).
    // register remains a well-defined no-op (parity with @ever-zero/plugin-runtime-eve).
    const providesMaterialize = (plugin.provides ?? []).some(
      (r) => r.ref === MaterializationProviderRef,
    );
    expect(providesMaterialize).toBe(true);
    expect(typeof plugin.register).toBe("function"); // present, reserved for future contributions
  });
});

describe("hooks — opt-in select + render:setup, attached without touching @ever-zero/*", () => {
  it("taps the render:setup lifecycle hook", () => {
    expect(typeof plugin.hooks?.["render:setup"]).toBe("function");
  });
});
