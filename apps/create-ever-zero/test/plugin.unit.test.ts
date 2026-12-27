/**
 * The create-ever-zero EverPlugin definition (src/plugin.ts) + the public barrel
 * (src/index.ts), neither of which any existing suite imported (both at 0%).
 *
 * plugin.ts carries REAL wiring + branch logic: the `create-ever-zero` command's `run` resolves its first
 * arg to a project name (string ⇒ name, else undefined) and the plugin `provides` the git ref +
 * `register`s the command on CommandPoint. These drive that wiring against a fake registrar and stub
 * the scaffolder so the arg-resolution branch is asserted WITHOUT real on-disk scaffolding.
 */

import { describe, expect, it, vi } from "vitest";

// Stub the heavy scaffolder so the command's `run` is observable as a pure arg-resolver — we assert
// WHAT options it forwards (the string⇒{name} vs non-string⇒{} branch), not that it scaffolds.
const runScaffolder = vi.fn(async (opts?: unknown) => ({ forwarded: opts }) as never);
vi.mock("../src/scaffolder.js", () => ({ runScaffolder }));

const { default: plugin } = await import("../src/plugin.js");
const { CommandPoint, GitProviderRef } = await import("@ever-zero/plugin");

/** A fake registrar capturing what `register` adds to each point. */
function fakeRegistrar() {
  const added = new Map<string, unknown[]>();
  return {
    reg: {
      get: (point: { id: string }) => ({
        add: (item: unknown) => {
          const list = added.get(point.id) ?? [];
          list.push(item);
          added.set(point.id, list);
        },
      }),
    },
    added,
  };
}

describe("create-ever-zero plugin definition (src/plugin.ts)", () => {
  it("is a named plugin that provides the GitProviderRef as a singleton", () => {
    expect(plugin.name).toBe("create-ever-zero");
    const provided = plugin.provides ?? [];
    const gitBinding = provided.find((p) => p.ref === GitProviderRef);
    expect(gitBinding).toBeDefined();
    expect(gitBinding?.lifetime).toBe("singleton");
    // The bound impl is a real commit-capable provider (has init + commit).
    expect(typeof (gitBinding?.impl as { commit?: unknown }).commit).toBe("function");
  });

  it("register() contributes exactly one `create-ever-zero` command onto CommandPoint", () => {
    const { reg, added } = fakeRegistrar();
    plugin.register?.(reg as never);
    const cmds = added.get(CommandPoint.id) ?? [];
    expect(cmds).toHaveLength(1);
    expect((cmds[0] as { name: string }).name).toBe("create-ever-zero");
  });

  it("the command's run forwards a string arg as { name } (the string branch)", async () => {
    runScaffolder.mockClear();
    const { reg, added } = fakeRegistrar();
    plugin.register?.(reg as never);
    const cmd = (added.get(CommandPoint.id) ?? [])[0] as { run: (...a: unknown[]) => unknown };
    await cmd.run("acme");
    expect(runScaffolder).toHaveBeenCalledWith({ name: "acme" });
  });

  it("the command's run forwards a non-string arg as {} (the undefined branch)", async () => {
    runScaffolder.mockClear();
    const { reg, added } = fakeRegistrar();
    plugin.register?.(reg as never);
    const cmd = (added.get(CommandPoint.id) ?? [])[0] as { run: (...a: unknown[]) => unknown };
    await cmd.run(42); // not a string ⇒ name resolves to undefined ⇒ {}
    expect(runScaffolder).toHaveBeenCalledWith({});
    await cmd.run(); // no arg at all ⇒ also {}
    expect(runScaffolder).toHaveBeenLastCalledWith({});
  });
});

describe("create-ever-zero public barrel (src/index.ts)", () => {
  it("re-exports the plugin as default + the orchestrator/onramp surface", async () => {
    const mod = await import("../src/index.js");
    expect((mod.default as { name: string }).name).toBe("create-ever-zero");
    // A representative sampling across the barrel's three groups (orchestrators / on-ramp / templates).
    expect(typeof mod.runScaffolder).toBe("function");
    expect(typeof mod.runOnboarding).toBe("function");
    expect(typeof mod.validateProjectName).toBe("function");
    expect(typeof mod.scaffold).toBe("function");
    expect(typeof mod.buildEverYml).toBe("function");
    expect(typeof mod.classifyDirectory).toBe("function");
    expect(typeof mod.ROOT_CONFIG_NAME).toBe("string");
  }, 30000); // a cold import of the whole barrel took 5,048 ms on a loaded CI node, over the 5 s default.
});
