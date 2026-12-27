/**
 * Additive coverage for the hardened ToolHost: the opt-in least-privilege capability check
 * (`enforceCapabilities`, off by default so current behavior is unchanged), the gate-config
 * passthrough, and the `has`/`get`/`getAllowRules` introspection helpers. The default-constructed
 * host behaves exactly as before (a guarded call clears the gate without a capability check).
 */

import { describe, expect, it, vi } from "vitest";
import { ToolHost } from "../../src/console/tool-host.js";
import { DEFAULT_CODE_EXTENSIONS } from "../../src/console/permission.js";
import type { ConsoleTool, ToolContext, AllowRule } from "../../src/console/contracts.js";
import type { ConsoleHook } from "../../src/console/contracts-v2.js";

const ctx: ToolContext = { sessionId: "s1", mode: "accept-edits", repoRoot: "/r" };

function tool(overrides: Partial<ConsoleTool> = {}): ConsoleTool {
  return {
    name: "edit-content",
    source: "plugin",
    kind: "edit",
    capabilities: ["edit"],
    inputSchema: {},
    invoke: vi.fn(async () => ({ ok: 1 })),
    ...overrides,
  };
}

describe("ToolHost — default behavior unchanged (zero regression)", () => {
  it("a default host runs a write tool that does NOT declare its capability (advisory by default)", async () => {
    const t = tool({ capabilities: [] }); // no declared capability.
    const host = new ToolHost();
    const out = await host.guard(t, ctx)({});
    expect(out.ok).toBe(true); // capabilities are advisory unless enforcement is opted into.
    expect(t.invoke).toHaveBeenCalledTimes(1);
  });
});

describe("ToolHost — opt-in capability enforcement (additive)", () => {
  it("STOPS a write tool whose kind is not in its declared capabilities, before invoke", async () => {
    const t = tool({ capabilities: [] });
    const host = new ToolHost({ enforceCapabilities: true });
    const out = await host.guard(t, ctx)({});
    expect(out.ok).toBe(false);
    expect(out.ok === false && out.reason).toBe("undeclared-capability");
    expect(t.invoke).not.toHaveBeenCalled();
  });

  it("ALLOWS a write tool that declares its matching capability", async () => {
    const t = tool({ capabilities: ["edit"] });
    const host = new ToolHost({ enforceCapabilities: true });
    const out = await host.guard(t, ctx)({});
    expect(out.ok).toBe(true);
  });

  it("a read tool is unaffected by capability enforcement (no write to gate)", async () => {
    const t = tool({ name: "why", kind: "read", capabilities: [] });
    const host = new ToolHost({ enforceCapabilities: true });
    const out = await host.guard(t, { ...ctx, mode: "read-only" })({});
    expect(out.ok).toBe(true);
  });

  it("STOPS a build/deploy tool whose kind is undeclared (the check covers every write kind, §31)", async () => {
    const host = new ToolHost({ enforceCapabilities: true });
    for (const kind of ["build", "deploy"] as const) {
      const t = tool({ name: `do-${kind}`, kind, capabilities: ["edit"] }); // declares edit, not its kind.
      const out = await host.guard(t, ctx)({});
      expect(out.ok).toBe(false);
      expect(out.ok === false && out.reason).toBe("undeclared-capability");
      expect(t.invoke).not.toHaveBeenCalled();
    }
  });

  it("the undeclared-capability denial short-circuits BEFORE the gate/hooks — even under bypass", async () => {
    // bypass mode would clear the permission gate; a PreToolUse hook would otherwise be consulted.
    // The least-privilege check fires FIRST (it widens DOING, not BYPASS): the hook is never reached
    // and the tool never invokes.
    const hook = vi.fn((): { decision: "allow" } => ({ decision: "allow" }));
    const allowHook: ConsoleHook = { event: "PreToolUse", run: hook };
    const t = tool({ capabilities: [] }); // undeclared edit capability.
    const host = new ToolHost({ enforceCapabilities: true });
    host.addHook(allowHook);
    const out = await host.guard(t, { ...ctx, mode: "bypass" })({});
    expect(out.ok).toBe(false);
    expect(out.ok === false && out.reason).toBe("undeclared-capability");
    expect(hook).not.toHaveBeenCalled(); // the PreToolUse hook was never consulted.
    expect(t.invoke).not.toHaveBeenCalled();
  });

  it("with enforceCapabilities=true: an UNDECLARED-kind tool is DENIED while a DECLARED-kind tool PASSES", async () => {
    // The `true` branch (tool-host.ts §enforceCapabilities) as a single least-privilege contract:
    // a tool that did NOT declare its own kind in `capabilities` is stopped with
    // `undeclared-capability` before invoke, and a tool that DID declare it clears the check and runs
    // — same host, same args, so the ONLY difference is the declaration (§31).
    const host = new ToolHost({ enforceCapabilities: true });

    const undeclared = tool({ name: "edit-undeclared", kind: "edit", capabilities: ["read"] }); // edit not declared.
    const denied = await host.guard(undeclared, ctx)({});
    expect(denied.ok).toBe(false);
    expect(denied.ok === false && denied.reason).toBe("undeclared-capability");
    expect(undeclared.invoke).not.toHaveBeenCalled(); // stopped BEFORE execution.

    const declared = tool({ name: "edit-declared", kind: "edit", capabilities: ["edit"] }); // edit declared.
    const passed = await host.guard(declared, ctx)({});
    expect(passed.ok).toBe(true); // the matching declaration clears the least-privilege check.
    expect(declared.invoke).toHaveBeenCalledTimes(1); // and the tool actually ran.
  });
});

describe("ToolHost — gate-config passthrough (additive)", () => {
  it("a broader code-extension set rejects an otherwise-cleared edit at execution", async () => {
    const t = tool({
      invoke: vi.fn(async () => ({ edit: { path: "scripts/x.py", target: "content", diff: "+ x" } })),
    });
    const host = new ToolHost({ gate: { codeExtensions: [...DEFAULT_CODE_EXTENSIONS, ".py"] } });
    await expect(host.guard(t, ctx)({})).rejects.toThrow(/code-shaped/i);
  });
});

describe("ToolHost — introspection helpers (additive)", () => {
  it("has/get round-trip a mounted tool", () => {
    const host = new ToolHost();
    expect(host.has("edit-content")).toBe(false);
    const t = tool();
    host.mount(t);
    expect(host.has("edit-content")).toBe(true);
    expect(host.get("edit-content")).toBe(t);
    expect(host.get("missing")).toBeUndefined();
  });

  it("getAllowRules reflects setAllowRules", () => {
    const host = new ToolHost();
    expect(host.getAllowRules()).toEqual([]);
    const rules: AllowRule[] = [{ repoRoot: "/r", pattern: "content/*", grantedAt: "t" }];
    host.setAllowRules(rules);
    expect(host.getAllowRules()).toEqual(rules);
  });
});
