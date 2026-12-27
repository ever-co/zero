/**
 * @ever-zero/plugin-sandbox-agentos — the plugin wiring (054, T021/T023-unit; FR-004/FR-008, NFR-008).
 *
 * `definePlugin` keeps the entry WORK-FREE at import; `provides` binds BOTH the 054
 * active-provider ref (`ever.sandbox` → the `SandboxProvider` FACTORY) and the per-backend ref
 * (`ever.sandbox.agentos` → the constructed host), the two-token coexistence the seam promises.
 */

import { describe, it, expect } from "vitest";
import { SandboxProviderRef } from "@ever-zero/plugin";
import type { SandboxProvider, ServerSandbox } from "@ever-zero/core";
import sandboxAgentosPlugin, { ServerSandboxAgentosRef } from "../src/index.js";
import type { AgentosSandboxProvider } from "../src/index.js";

describe("the plugin surface (work-free entry, two coexisting tokens)", () => {
  it("is a plain definePlugin value with the package name", () => {
    expect(sandboxAgentosPlugin.name).toBe("@ever-zero/plugin-sandbox-agentos");
    expect(Array.isArray(sandboxAgentosPlugin.provides)).toBe(true);
  });

  it("binds the ACTIVE-provider ref ever.sandbox to the AgentOS SandboxProvider factory", () => {
    const binding = sandboxAgentosPlugin.provides!.find((p) => p.ref.id === SandboxProviderRef.id);
    expect(binding).toBeDefined();
    const provider = (binding!.impl as (ctx: unknown) => SandboxProvider)({});
    expect(provider.backend).toBe("agentos");
    // The boot resolver's clearedJs threading seam is present (contract I12).
    expect(typeof (provider as AgentosSandboxProvider).withClearedJs).toBe("function");
  });

  it("ALSO binds the per-backend ref ever.sandbox.agentos to a constructed host (FR-004)", () => {
    expect(ServerSandboxAgentosRef.id).toBe("ever.sandbox.agentos");
    const binding = sandboxAgentosPlugin.provides!.find(
      (p) => p.ref.id === ServerSandboxAgentosRef.id,
    );
    expect(binding).toBeDefined();
    const host = (binding!.impl as (ctx: unknown) => ServerSandbox)({});
    expect(host.backend).toBe("agentos");
    expect(typeof host.run).toBe("function");
  });
});
