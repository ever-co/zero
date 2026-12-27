/**
 * the `0` CLI authored as an Ever Zero plugin (src/plugin.ts). `definePlugin` is a typed
 * identity helper, so the plugin object IS the export; these tests drive its REAL register/observe
 * surface against a faithful in-test {@link Registrar} (a Map-backed accumulator implementing the SAME
 * `get(point).add(item)` contract the kernel supplies at boot). They assert genuine observable
 * behavior: every verb-register name from COMMAND_SURFACE is contributed to the CommandPoint, a
 * telemetry sink is added to the ObservabilityPoint, and the observe hook accepts an event
 * fire-and-forget. No kernel boot, no model.
 */

import { describe, expect, it } from "vitest";
import everCliPlugin from "../src/plugin.js";
import { CommandPoint, ObservabilityPoint } from "@ever-zero/plugin";
import type { ExtensionPoint, Registrar, ContributionAccumulator } from "@ever-zero/plugin";
import { COMMAND_SURFACE } from "../src/command-surface.js";

/** A faithful Map-backed Registrar: one accumulator per point, `.add` collects items (kernel parity). */
function makeRegistrar(): { reg: Registrar; items: Map<ExtensionPoint<unknown>, unknown[]> } {
  const items = new Map<ExtensionPoint<unknown>, unknown[]>();
  const reg: Registrar = {
    get<T>(point: ExtensionPoint<T>): ContributionAccumulator<T> {
      const key = point as ExtensionPoint<unknown>;
      if (!items.has(key)) items.set(key, []);
      return { add: (item: T) => void items.get(key)!.push(item) };
    },
  };
  return { reg, items };
}

describe("ever-cli plugin — definePlugin identity + metadata", () => {
  it("carries the documented name + pre enforcement (surface present before contributed verbs)", () => {
    expect(everCliPlugin.name).toBe("ever-cli");
    expect(everCliPlugin.enforce).toBe("pre");
  });
});

describe("register(reg) — contributes the verb surface + a telemetry sink", () => {
  it("adds EXACTLY the COMMAND_SURFACE verb-register names to the CommandPoint", () => {
    const { reg, items } = makeRegistrar();
    everCliPlugin.register!(reg);

    const contributed = (items.get(CommandPoint as ExtensionPoint<unknown>) ?? []) as { name: string; run: () => unknown }[];
    const expected = COMMAND_SURFACE.filter((v) => v.register === "verb").map((v) => v.name);
    expect(contributed.map((c) => c.name)).toEqual(expected);
  });

  it("each contribution's run() returns the underlying verb descriptor (the metadata marker)", () => {
    const { reg, items } = makeRegistrar();
    everCliPlugin.register!(reg);
    const contributed = (items.get(CommandPoint as ExtensionPoint<unknown>) ?? []) as { name: string; run: () => { name: string } }[];
    const first = contributed[0]!;
    // The thin `run` marker yields the typed verb catalog entry it was built from.
    expect(first.run().name).toBe(first.name);
  });

  it("adds a named observability sink whose emit is callable fire-and-forget", () => {
    const { reg, items } = makeRegistrar();
    everCliPlugin.register!(reg);
    const sinks = (items.get(ObservabilityPoint as ExtensionPoint<unknown>) ?? []) as { name: string; emit: (e: unknown) => void }[];
    expect(sinks).toHaveLength(1);
    expect(sinks[0]!.name).toBe("ever-cli");
    // The sink swallows the event (telemetry is fire-and-forget) — calling it must not throw.
    expect(() => sinks[0]!.emit({ type: "verb", name: "build" })).not.toThrow();
  });
});

describe("hooks.observe — the parallel observe phase", () => {
  it("accepts a lifecycle event fire-and-forget (no throw, no return value)", () => {
    const observe = everCliPlugin.hooks!.observe!;
    expect(observe({ type: "deploy", env: "preview" } as never)).toBeUndefined();
  });
});
