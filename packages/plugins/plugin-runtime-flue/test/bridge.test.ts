/**
 * @ever-zero/plugin-runtime-flue · test/bridge.test.ts — T017: sandbox + MCP backend selectors.
 *
 * Selecting the Flue runtime NEVER silently changes the sandbox or MCP backend (FR-018/FR-020):
 *   - sandbox DEFAULTS to Ever Zero's own `node:vm` ServerSandbox; Flue's `local()` is OPT-IN (`sandbox:
 *     runtime`).
 *   - MCP DEFAULTS to `@ever-zero/plugin-proto-mcp`; Flue's `@modelcontextprotocol/sdk` is OPT-IN.
 * Both are thin selectors over PUBLIC surfaces, defaulting to Ever Zero's; a backend change is always an
 *   explicit ever.yml choice, never a side effect of selecting Flue.
 *
 * Creds-free + deterministic. RED until T028.
 */

import { describe, expect, it } from "vitest";

import { resolveSandbox } from "../src/bridge/sandbox.js";
import { resolveMcp } from "../src/bridge/mcp.js";
import { DEFAULT_FLUE_SANDBOX } from "../src/config.js";

describe("resolveSandbox — default node:vm (Ever Zero), Flue local() opt-in", () => {
  it("the default host is Ever Zero's node:vm sandbox", () => {
    expect(DEFAULT_FLUE_SANDBOX).toBe("ever");
    const ever = resolveSandbox("ever");
    expect(ever.backend).toBe("ever");
    expect(ever.host).toMatch(/node:vm/);
  });

  it("the Flue runtime sandbox is OPT-IN (sandbox: runtime → Flue local())", () => {
    const runtime = resolveSandbox("runtime");
    expect(runtime.backend).toBe("runtime");
    expect(runtime.host).toMatch(/local|flue/i);
  });

  it("never silently changes backend: the choice is exactly the requested host", () => {
    expect(resolveSandbox("ever").backend).not.toBe(resolveSandbox("runtime").backend);
  });
});

describe("resolveMcp — default proto-mcp (Ever Zero), Flue MCP sdk opt-in", () => {
  it("the default MCP backend is Ever Zero's @ever-zero/plugin-proto-mcp", () => {
    const ever = resolveMcp("ever");
    expect(ever.backend).toBe("ever");
    expect(ever.module).toMatch(/proto-mcp/);
  });

  it("the Flue MCP backend (@modelcontextprotocol/sdk) is OPT-IN", () => {
    const runtime = resolveMcp("runtime");
    expect(runtime.backend).toBe("runtime");
    expect(runtime.module).toMatch(/modelcontextprotocol/);
  });
});
