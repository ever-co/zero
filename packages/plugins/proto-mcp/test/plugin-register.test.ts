/**
 * @ever-zero/proto-mcp — the plugin default export wires ONE MCP ProtocolContribution onto ProtocolPoint
 * (FR-008: each surface is a swappable proto-* plugin registered against the kernel's protocol
 * extension point). We drive `register(reg)` with an in-test fake Registrar that records `.add(...)`
 * on the real `ProtocolPoint`, asserting the contribution lands at `/mcp` with read capability.
 */

import { describe, expect, it } from "vitest";
import { ProtocolPoint } from "@ever-zero/plugin";
import type { ExtensionPoint, Registrar } from "@ever-zero/plugin";

import plugin from "../src/index.js";
import { MCP_PATH } from "../src/contribution.js";

/** A fake Registrar that records every `.add(item)` per extension-point id. */
function recordingRegistrar() {
  const added = new Map<string, unknown[]>();
  const reg: Registrar = {
    get<T>(point: ExtensionPoint<T>) {
      return {
        add(item: T) {
          const list = added.get(point.id) ?? [];
          list.push(item);
          added.set(point.id, list);
        },
      };
    },
  };
  return { reg, added };
}

describe("@ever-zero/proto-mcp plugin registration", () => {
  it("is named and exposes a register() hook", () => {
    expect(plugin.name).toBe("@ever-zero/proto-mcp");
    expect(typeof plugin.register).toBe("function");
  });

  it("adds exactly ONE contribution to ProtocolPoint at /mcp (FR-008)", () => {
    const { reg, added } = recordingRegistrar();
    plugin.register?.(reg);

    const contributions = added.get(ProtocolPoint.id) ?? [];
    expect(contributions).toHaveLength(1);

    const c = contributions[0] as {
      path: string;
      capabilities: readonly string[];
      build: (...args: unknown[]) => unknown;
    };
    expect(c.path).toBe(MCP_PATH);
    expect(c.capabilities).toEqual(["read"]);
    expect(typeof c.build).toBe("function");

    // Invoke the registered `build` adapter so the index.ts kernel-signature adapter (which forwards
    // args[0] to the typed contribution.build) is exercised — it returns a real Fetch handler.
    const emptySchema = { collections: [], get types() { return this.collections; } };
    const handler = c.build(emptySchema);
    expect(typeof handler).toBe("function");
  });

  it("contributes ONLY to ProtocolPoint (no stray points touched)", () => {
    const { reg, added } = recordingRegistrar();
    plugin.register?.(reg);
    expect([...added.keys()]).toEqual([ProtocolPoint.id]);
  });
});
