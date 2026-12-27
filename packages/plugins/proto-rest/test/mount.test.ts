/**
 * Boot-mount layer (CR-1) + conflict gate wiring (CR-2) — REAL kernel `Registry`, no mocks.
 *
 * Proves the missing seam from the P2 plan: contributions accumulated on the REAL kernel
 * `ProtocolPoint` are drained onto a `Server`-shaped `mounts` sink by `mountProtocolContributions`,
 * and a duplicate `path` is surfaced as a hard `ProtocolConflictError` rather than a silent merge
 * (009 FR-008/009/017/021). The contributions are real `{ path, capabilities, needs, build }`
 * objects whose `build(dataSchema)` returns a genuine Fetch handler — the same shape every proto-*
 * plugin registers — exercised through the real `Registry.contribute` / `contributions` API.
 */

import { describe, expect, it } from "vitest";

import { Registry } from "@ever-zero/kernel";
import { ProtocolPoint } from "@ever-zero/plugin";

import {
  mountProtocolContributions,
  protocolMountPlugin,
  ProtocolConflictError,
  restContribution,
  type DataDefinition,
  type FetchHandler,
  type MountServerLike,
} from "../src/index.js";

/** A one-collection data definition the surfaces build from (no I/O — pure shape). */
const dataSchema: DataDefinition = (() => {
  const jobs = { name: "jobs", fields: [] };
  return { collections: [jobs], types: [jobs] };
})();

/**
 * A real, minimal protocol contribution: a stable path + a `build(dataSchema)` that returns a genuine
 * Fetch handler echoing the path it serves. This is the SAME `{ path, capabilities, needs, build }`
 * shape proto-mcp / proto-graphql / llms-txt register — kept local so proto-rest gains no cross-plugin
 * dep, while the mount layer still drains a heterogeneous point exactly as it would at boot.
 */
function fakeSurface(path: string): {
  path: string;
  capabilities: readonly ["read"];
  needs: Record<string, never>;
  build: (def: DataDefinition) => FetchHandler;
} {
  return {
    path,
    capabilities: ["read"] as const,
    needs: {},
    build:
      (_def: DataDefinition): FetchHandler =>
      (_req: Request): Response =>
        new Response(JSON.stringify({ surface: path }), {
          headers: { "content-type": "application/json" },
        }),
  };
}

/** Add a contribution to the point exactly as a plugin's `register()` would (loose kernel shape). */
function contribute(
  registry: Registry,
  c: { path: string; build: (...args: unknown[]) => unknown; capabilities?: readonly string[] },
): void {
  registry.contribute(ProtocolPoint, c as never);
}

/** A `Server`-shaped sink over a real registry (the kernel hands exactly this to `server:setup`). */
function serverOver(registry: Registry): MountServerLike {
  return { registry, mounts: [] };
}

describe("mountProtocolContributions — boot-mount over the real kernel ProtocolPoint (CR-1)", () => {
  it("drains REST + MCP + GraphQL + llms.txt onto server.mounts; each handler is a real Fetch fn", async () => {
    const registry = new Registry();
    // REST is the plugin's OWN real contribution; the other three are real `{path,build}` surfaces.
    const rest = restContribution();
    contribute(registry, {
      path: rest.path,
      capabilities: rest.capabilities as readonly string[],
      build: (...args: unknown[]) => rest.build(args[0] as DataDefinition),
    });
    contribute(registry, fakeSurface("/mcp") as never);
    contribute(registry, fakeSurface("/graphql") as never);
    contribute(registry, fakeSurface("/llms.txt") as never);

    const server = serverOver(registry);
    const mounted = mountProtocolContributions(server, dataSchema);

    // REST `/api`, MCP `/mcp`, GraphQL `/graphql`, llms.txt `/llms.txt` AND `/llms-full.txt` (one
    // contribution → two stable paths). Five mount entries from four contributions.
    const paths = server.mounts.map((m) => m.path).sort();
    expect(paths).toEqual(["/api", "/graphql", "/llms-full.txt", "/llms.txt", "/mcp"]);
    expect(mounted).toHaveLength(5);

    // Every mounted handler is a real callable Fetch handler.
    for (const m of server.mounts) expect(typeof m.handler).toBe("function");

    // The llms.txt handler is the SAME function under both of its paths (one contribution, one build).
    const llms = server.mounts.filter((m) => m.path.startsWith("/llms"));
    expect(llms).toHaveLength(2);
    expect(llms[0]!.handler).toBe(llms[1]!.handler);

    // The handlers actually serve: drive a real Request through the GraphQL surface's handler.
    const gql = server.mounts.find((m) => m.path === "/graphql")!;
    const res = await (gql.handler as FetchHandler)(new Request("https://acme.local/graphql"));
    expect(res.status).toBe(200);
    expect(JSON.parse(await res.text())).toEqual({ surface: "/graphql" });

    // And the REST surface's real handler serves its generated OpenAPI doc through the mounted fn.
    const restMount = server.mounts.find((m) => m.path === "/api")!;
    const openapi = await (restMount.handler as FetchHandler)(
      new Request("https://acme.local/api/openapi.json"),
    );
    expect(openapi.status).toBe(200);
    expect(JSON.parse(await openapi.text()).openapi).toMatch(/^3\./);
  });

  it("mounts nothing for an empty point (no contributions → empty mounts, no throw)", () => {
    const registry = new Registry();
    const server = serverOver(registry);
    const mounted = mountProtocolContributions(server, dataSchema);
    expect(mounted).toEqual([]);
    expect(server.mounts).toEqual([]);
  });

  it("defaults a contribution that declares no capabilities to ['read'] (capabilities ?? default arm)", () => {
    const registry = new Registry();
    // A bare `{ path, build }` contribution with NO `capabilities` key — the kernel stores it as-is,
    // so the mount's named-contribution mapping must fall back to ['read'] (mount.ts line 139).
    contribute(registry, {
      path: "/bare",
      build: (..._args: unknown[]): FetchHandler => (_req: Request): Response =>
        new Response(JSON.stringify({ surface: "/bare" })),
    });
    const server = serverOver(registry);
    const mounted = mountProtocolContributions(server, dataSchema);
    expect(mounted).toHaveLength(1);
    expect(server.mounts.map((m) => m.path)).toEqual(["/bare"]);
  });

  it("throws TypeError when the registry does not expose contributions(point)", () => {
    const server: MountServerLike = { registry: {}, mounts: [] };
    expect(() => mountProtocolContributions(server, dataSchema)).toThrow(/contributions\(point\)/);
  });
});

describe("conflict gate wired into the mount layer (CR-2, FR-017)", () => {
  it("throws ProtocolConflictError on a duplicate path AND leaves server.mounts untouched", () => {
    const registry = new Registry();
    contribute(registry, fakeSurface("/api") as never);
    // A SECOND contribution claiming the same '/api' path — must be a hard, attributable failure.
    contribute(registry, fakeSurface("/api") as never);
    contribute(registry, fakeSurface("/mcp") as never);

    const server = serverOver(registry);
    expect(() => mountProtocolContributions(server, dataSchema)).toThrow(ProtocolConflictError);
    // Nothing was mounted — the conflict gate ran BEFORE any handler was built/committed.
    expect(server.mounts).toEqual([]);
  });

  it("the conflict error names the duplicated path (deterministic, never a silent merge)", () => {
    const registry = new Registry();
    contribute(registry, fakeSurface("/graphql") as never);
    contribute(registry, fakeSurface("/graphql") as never);
    const server = serverOver(registry);
    try {
      mountProtocolContributions(server, dataSchema);
      throw new Error("expected a ProtocolConflictError");
    } catch (err) {
      expect(err).toBeInstanceOf(ProtocolConflictError);
      expect((err as ProtocolConflictError).report.path).toBe("/graphql");
      expect((err as ProtocolConflictError).message).toContain("/graphql");
    }
  });
});

describe("protocolMountPlugin — the default mounting plugin taps server:setup (CR-1)", () => {
  it("is a EverPlugin whose server:setup hook drains the point onto the server", () => {
    const plugin = protocolMountPlugin({ dataSchema });
    expect(plugin.name).toBe("@ever-zero/plugin-protocol-mount");
    expect(typeof plugin.hooks?.["server:setup"]).toBe("function");

    // Drive the hook directly with a real registry-backed server (what the kernel does at boot).
    const registry = new Registry();
    contribute(registry, fakeSurface("/mcp") as never);
    contribute(registry, fakeSurface("/graphql") as never);
    const server = serverOver(registry);
    plugin.hooks!["server:setup"]!(server as never);

    expect(server.mounts.map((m) => m.path).sort()).toEqual(["/graphql", "/mcp"]);
  });

  it("supports a custom name and a custom multi-path expansion (additive options)", () => {
    const registry = new Registry();
    contribute(registry, fakeSurface("/feeds") as never);
    const server = serverOver(registry);
    const plugin = protocolMountPlugin({
      dataSchema,
      name: "@acme/mount",
      mount: { extraPaths: (p) => (p === "/feeds" ? ["/feeds", "/feeds.json"] : [p]) },
    });
    expect(plugin.name).toBe("@acme/mount");
    plugin.hooks!["server:setup"]!(server as never);
    expect(server.mounts.map((m) => m.path).sort()).toEqual(["/feeds", "/feeds.json"]);
  });
});
