/**
 * Plugin registration + the ProtocolContribution shape (FR-008, FR-016, FR-002).
 *
 * Exercises the default export against a FAKE Registrar (no kernel, no IO): registering the plugin
 * MUST add exactly one contribution to ProtocolPoint mounted at '/api', and the typed
 * `restContribution()` MUST declare read-only capabilities and an empty network need (least
 * privilege, NFR-009).
 */

import { describe, expect, it, vi } from "vitest";
import { ProtocolPoint } from "@ever-zero/plugin";
import type { ExtensionPoint } from "@ever-zero/plugin";
import protoRestPlugin, {
  restContribution,
  REST_PATH,
  REST_CAPABILITIES,
  VERSION,
} from "../src/index.js";

/** A minimal in-test Registrar fake: records every `.add` against each point. */
function fakeRegistrar() {
  const added = new Map<string, unknown[]>();
  const get = vi.fn(<T>(point: ExtensionPoint<T>) => ({
    add: (item: T) => {
      const list = added.get(point.id) ?? [];
      list.push(item);
      added.set(point.id, list);
    },
  }));
  return { reg: { get }, added };
}

describe("protoRestPlugin.register (FR-008 — swappable contribution on ProtocolPoint)", () => {
  it("adds exactly one contribution to the ProtocolPoint, mounted at /api", () => {
    const { reg, added } = fakeRegistrar();
    protoRestPlugin.register!(reg);

    expect(reg.get).toHaveBeenCalledWith(ProtocolPoint);
    const contributions = added.get(ProtocolPoint.id) ?? [];
    expect(contributions).toHaveLength(1);
    const item = contributions[0] as { path: string; build: unknown };
    expect(item.path).toBe("/api");
    expect(typeof item.build).toBe("function");
  });

  it("does not contribute to any other extension point", () => {
    const { reg, added } = fakeRegistrar();
    protoRestPlugin.register!(reg);
    expect([...added.keys()]).toEqual([ProtocolPoint.id]);
  });

  it("carries the package name", () => {
    expect(protoRestPlugin.name).toBe("@ever-zero/proto-rest");
  });
});

describe("restContribution (FR-016/NFR-009 — declared least-privilege contract)", () => {
  it("declares the stable /api mount path and read-only capabilities", () => {
    const c = restContribution();
    expect(c.path).toBe(REST_PATH);
    expect(REST_PATH).toBe("/api");
    expect(c.capabilities).toEqual(["read"]);
    expect(REST_CAPABILITIES).toEqual(["read"]);
    // MVP is read-only; `act` is gated on the auth decision (D11) and must NOT be claimed yet.
    expect(c.capabilities).not.toContain("act");
  });

  it("declares an empty network need (no host access requested)", () => {
    const c = restContribution();
    expect(c.needs).toEqual({ network: [] });
  });

  it("its build() returns a Fetch handler usable without a kernel", async () => {
    const c = restContribution();
    const handler = c.build({
      collections: [{ name: "jobs", fields: [] }],
      types: [{ name: "jobs", fields: [] }],
    });
    expect(typeof handler).toBe("function");
    const res = await handler(new Request("http://localhost/api/openapi.json"));
    expect(res.status).toBe(200);
  });

  it("exposes a pre-alpha version marker", () => {
    expect(VERSION).toBe("0.0.0");
  });
});
