/**
 * E-F45 · SHIPPED proto plugins served through the REAL kernel boot + the REAL shipped mount plugin.
 *
 * E-F14 (`e-f14-boot-mount-serve.e2e.test.ts`) proved boot→mount→serve, but it built the protocol
 * plugins HAND-ROLLED: a local `surfacePlugin(name, path, build)` that always INJECTS the test `root`
 * into each surface, plus a test-local `mountCapturePlugin`. It never booted the ACTUAL published
 * `@ever-zero/proto-*` `definePlugin` default exports, nor the ACTUAL shipped `protocolMountPlugin` —
 * exactly where an "options-injection / selection" regression would hide: do the SHIPPED plugin
 * defaults (with their OWN default grounding) register on `ProtocolPoint` and serve through a real
 * boot, and does the SHIPPED mount hook drain them onto `server.mounts` at `server:setup`?
 *
 * This drives the REAL shipped wiring:
 *   - the published `@ever-zero/proto-rest` default plugin (its `register()` adds `restContribution()`),
 *   - the published `@ever-zero/proto-mcp` default plugin (its `register()` adds `mcpContribution()`),
 *   - the published `@ever-zero/proto-graphql` default plugin (its `register()` adds `graphqlContribution`),
 *   - the published `@ever-zero/proto-rest` `protocolMountPlugin({ dataSchema })` — the SHIPPED `server:setup`
 *     hook the runtime actually uses (NOT a test-local capture).
 *
 * It boots a REAL `@ever-zero/kernel` over those four, lets the SHIPPED mount hook drain `ProtocolPoint`
 * onto the REAL kernel `Server.mounts`, then dispatches REAL `Request`s to the boot-mounted handlers
 * over a `<cwd>/data` on-disk repo (the SHIPPED defaults resolve `./data` against `process.cwd()`):
 *
 *   1. The boot is clean, the conflict gate passes, and `/api` + `/mcp` + `/graphql` all mount through
 *      the SHIPPED mount hook (proving the published plugin defaults register on the real point).
 *   2. MCP `tools/call list_jobs{team:ml}` and GraphQL `{ jobs(team:"ml") }` over the boot-mounted
 *      SHIPPED handlers each serve the SAME single grounded ML record from the on-disk repo — the
 *      SHIPPED creds-free fs default actually grounds through the real boot (not only with an injected
 *      root, as E-F14 used).
 *   3. AS-BUILT pin (re-audit note, not a speculative semantic change): the SHIPPED `@ever-zero/proto-rest`
 *      default registers `restContribution()` with NO pipeline, so a boot-mounted REST request returns
 *      the documented `503 { error: "pipeline_unavailable" }` — the surface is BUILT but waits for the
 *      runtime/host to inject the cache-first pipeline (contribution.ts L137-211). This is the shipped
 *      default contract; the host (kernel-bridge + runtime) injects the pipeline in production. We PIN
 *      it (and assert REST *does* serve once a host injects a pipeline via the OTHER shipped seam) so a
 *      future change that silently makes the bare default fabricate records would fail loudly here.
 *   4. The SHIPPED conflict gate fires at boot: a second contribution claiming `/api` degrades the
 *      SHIPPED mount plugin with a `ProtocolConflictError` and mounts NOTHING (FR-017).
 *
 * CREDS-FREE: MCP + GraphQL read the on-disk repo over `node:fs` through their SHIPPED default fs
 * resolver/reader; REST's bare default 503s (no fabrication); no model, no network, no DB. proto-rest
 * (+ the mount plugin) are imported by relative SOURCE path (their h3 vendor resolves from their own
 * node_modules — the E-F8/E-F14 pattern); proto-mcp + proto-graphql are package-name deps of apps/e2e;
 * the kernel is real. `process.cwd()` is set to the test repo for the boot and restored after.
 */

import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { bootFromPlugins } from "@ever-zero/kernel";
import type { EverPlugin } from "@ever-zero/plugin";
import { ProtocolPoint } from "@ever-zero/plugin";
import { type StandardSchema } from "@ever-zero/core";

// The SHIPPED mount plugin + conflict error + types — vendor-light SOURCE by relative path (E-F14 pattern).
import {
  protocolMountPlugin,
  mountProtocolContributions,
  ProtocolConflictError,
  type DataDefinition as RestDataDefinition,
  type FieldDef as RestFieldDef,
  type MountServerLike,
} from "../../../packages/plugins/proto-rest/src/index.js";

// The SHIPPED default plugins — the ACTUAL published `definePlugin` default exports under test.
import shippedRestPlugin from "../../../packages/plugins/proto-rest/src/index.js";
import shippedMcpPlugin from "@ever-zero/proto-mcp";
import shippedGraphqlPlugin from "@ever-zero/proto-graphql";

/* ------------------------------------------------------------------ ONE on-disk data repo ----- */

let repoRoot: string;
let priorCwd: string;
const ML = { title: "ML Researcher", team: "ml", location: "nyc" } as const;
const ROBOTICS = { title: "Robotics Engineer", team: "robotics", location: "remote" } as const;

beforeAll(async () => {
  repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ever-ef45-shipped-"));
  // The SHIPPED defaults resolve `./data` against process.cwd(); the data repo lives under `<repoRoot>/data`.
  const jobs = path.join(repoRoot, "data", "jobs");
  await fs.mkdir(jobs, { recursive: true });
  await fs.writeFile(path.join(jobs, "robotics-engineer.json"), JSON.stringify(ROBOTICS), "utf8");
  await fs.writeFile(
    path.join(jobs, "ml-researcher.md"),
    `---\ntitle: ${ML.title}\nteam: ${ML.team}\nlocation: ${ML.location}\n---\nWork on grounded retrieval.\n`,
    "utf8",
  );
  // Point process.cwd() at the repo so the SHIPPED defaults' `./data` resolution finds it.
  priorCwd = process.cwd();
  process.chdir(repoRoot);
});

afterAll(async () => {
  process.chdir(priorCwd);
  await fs.rm(repoRoot, { recursive: true, force: true });
});

/* ----------------------------------------------------- the ONE Standard-Schema data definition - */

function stringField(name: string, opts: { filterable?: boolean } = {}): RestFieldDef {
  const schema = z.string() as unknown as StandardSchema<unknown>;
  return { name, schema: schema as never, ...(opts.filterable ? { filterable: true } : {}) };
}

const dataSchema: RestDataDefinition = (() => {
  const jobs = {
    name: "jobs",
    fields: [
      stringField("title"),
      stringField("team", { filterable: true }),
      stringField("location", { filterable: true }),
    ],
  };
  return { collections: [jobs], types: [jobs] };
})();

/* --------------------------------------------------------------------- helpers (per surface) --- */

/**
 * Boot a REAL kernel over the given plugins + the SHIPPED `protocolMountPlugin` and return the REAL
 * kernel `Server.mounts` the shipped hook drained. We tap `server:setup` AFTER the mount plugin (a
 * later sequential tap) to read the same `server.mounts` array the mount hook just populated — the
 * actual sink the runtime drains into the h3 app.
 */
async function bootAndCollectMounts(
  plugins: EverPlugin[],
): Promise<{ mounts: Array<{ path: string; handler: unknown }>; degraded: readonly string[] }> {
  const captured: { mounts: Array<{ path: string; handler: unknown }> } = { mounts: [] };
  const reader: EverPlugin = {
    // Registered AFTER the mount plugin → its server:setup tap runs later → it reads the populated sink.
    name: "@e2e/mount-reader",
    hooks: {
      "server:setup": (server): void => {
        const s = server as unknown as { mounts: Array<{ path: string; handler: unknown }> };
        captured.mounts = s.mounts;
      },
    },
  };
  const resolved = await bootFromPlugins(
    { root: repoRoot, env: {}, selection: { providers: {}, extensions: [] }, mode: "dev" },
    [...plugins, protocolMountPlugin({ dataSchema }), reader],
  );
  return { mounts: captured.mounts, degraded: resolved.degraded };
}

function handlerFor(
  mounts: ReadonlyArray<{ path: string; handler: unknown }>,
  p: string,
): (req: Request) => Response | Promise<Response> {
  const m = mounts.find((x) => x.path === p);
  if (!m) throw new Error(`no boot-mounted handler at ${p}; mounted: ${mounts.map((x) => x.path).join(",")}`);
  return m.handler as (req: Request) => Response | Promise<Response>;
}

async function mcpRpc(
  handler: (req: Request) => Response | Promise<Response>,
  method: string,
  params: Record<string, unknown>,
  id: number,
): Promise<any> {
  const res = await handler(
    new Request("https://acme.local/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    }),
  );
  const text = await res.text();
  return JSON.parse(text.startsWith("data:") ? text.slice(text.indexOf("{")) : text);
}

function mcpToolText(rpc: any): string {
  const content = rpc?.result?.content;
  if (!Array.isArray(content)) throw new Error(`no MCP tool content: ${JSON.stringify(rpc)}`);
  return content.map((c: { text?: string }) => c.text ?? "").join("");
}

const normalize = (records: ReadonlyArray<Record<string, unknown>>): string =>
  JSON.stringify(
    records
      .map((r) => ({ title: r.title, team: r.team, location: r.location }))
      .sort((a, b) => String(a.title).localeCompare(String(b.title))),
  );

/* ============================================================================================== */

describe("E-F45 · the SHIPPED proto plugin defaults register + serve through ONE real kernel boot", () => {
  it("boots the SHIPPED REST + MCP + GraphQL defaults; the SHIPPED mount hook mounts all three at boot", async () => {
    const { mounts, degraded } = await bootAndCollectMounts([
      shippedRestPlugin,
      shippedMcpPlugin,
      shippedGraphqlPlugin,
    ]);
    // Boot was clean — every published plugin's register() ran and the shipped mount hook drained cleanly.
    expect(degraded).toEqual([]);

    // The SHIPPED mount plugin drained ProtocolPoint: the three published surfaces are mounted by boot.
    const paths = mounts.map((m) => m.path).sort();
    expect(paths).toEqual(["/api", "/graphql", "/mcp"]);
  });

  it("the SHIPPED MCP + GraphQL defaults SERVE the same grounded ML record from the on-disk repo", async () => {
    const { mounts } = await bootAndCollectMounts([shippedRestPlugin, shippedMcpPlugin, shippedGraphqlPlugin]);

    // MCP `tools/call list_jobs{team:ml}` over the SHIPPED boot-mounted handler → the single ML row,
    // grounded by the SHIPPED default fs resolver reading `<cwd>/data/jobs`.
    const mcp = handlerFor(mounts, "/mcp");
    const mcpCall = await mcpRpc(mcp, "tools/call", { name: "list_jobs", arguments: { team: "ml" } }, 2);
    expect(mcpCall.result?.isError ?? false).toBe(false);
    const mcpRows = (JSON.parse(mcpToolText(mcpCall)).records ?? []) as Array<Record<string, unknown>>;
    expect(mcpRows).toHaveLength(1);
    expect(mcpRows[0]!.title).toBe(ML.title);
    // The MCP result is grounded — it carries the datarepo provenance the guard asserted (FR-014).
    expect(mcpToolText(mcpCall)).toContain("datarepo:jobs/ml-researcher");

    // GraphQL `{ jobs(team:"ml") }` over the SHIPPED boot-mounted handler → the SAME grounded row.
    const graphql = handlerFor(mounts, "/graphql");
    const gqlRes = await graphql(
      new Request("https://acme.local/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: `{ jobs(team: "ml") { title team location } }` }),
      }),
    );
    expect(gqlRes.status).toBe(200);
    const gqlRows = ((JSON.parse(await gqlRes.text()) as any).data?.jobs ?? []) as Array<Record<string, unknown>>;
    expect(gqlRows).toHaveLength(1);

    // The grounded truth is byte-identical across both shipped transports after normalization (Principle 7).
    const want = normalize([ML]);
    expect(normalize(mcpRows)).toBe(want);
    expect(normalize(gqlRows)).toBe(want);
  });

  it("AS-BUILT: the SHIPPED bare REST default 503s pipeline_unavailable; REST serves once a host injects a pipeline", async () => {
    // (a) The SHIPPED `@ever-zero/proto-rest` default registers restContribution() with NO pipeline: a
    // boot-mounted REST query returns the documented 503 — the surface is BUILT but waits for the host
    // to inject the cache-first pipeline (contribution.ts). Pinned (not a speculative semantic change):
    // a future regression that made the bare default fabricate records instead would fail here.
    const { mounts } = await bootAndCollectMounts([shippedRestPlugin, shippedMcpPlugin, shippedGraphqlPlugin]);
    const rest = handlerFor(mounts, "/api");
    const bare = await rest(new Request("https://acme.local/api/jobs?team=ml"));
    expect(bare.status).toBe(503);
    const bareBody = JSON.parse(await bare.text());
    expect(bareBody.error).toBe("pipeline_unavailable");

    // The OpenAPI document is served by the bare default regardless (it needs no pipeline, FR-004) —
    // proving the bare surface IS mounted + live, it just has no resolved data pipeline yet.
    const openapi = await rest(new Request("https://acme.local/api/openapi.json"));
    expect(openapi.status).toBe(200);
    expect((JSON.parse(await openapi.text())).openapi).toMatch(/^3\./);

    // (b) When a HOST injects a pipeline through the SAME shipped seam (the runtime's job at boot), the
    // SHIPPED REST surface serves the grounded ML row — the 503 above is purely "no pipeline yet",
    // never a broken surface. We mount a host-configured REST contribution (the shipped fs pipeline)
    // alongside MCP/GraphQL on a fresh point to prove the lower-altitude shipped builder grounds.
    const { restContribution, localDataRepoPipeline, buildRestSurface } = await import(
      "../../../packages/plugins/proto-rest/src/index.js"
    );
    const hostRest: EverPlugin = {
      name: "@ever-zero/proto-rest-host",
      register(reg) {
        const c = restContribution({ pipeline: localDataRepoPipeline({ root: path.join(repoRoot, "data") }) });
        reg.get(ProtocolPoint).add({ path: c.path, build: (...a: unknown[]) => c.build(a[0] as RestDataDefinition) });
      },
    };
    const hostMounts = await bootAndCollectMounts([hostRest]);
    const hostRestHandler = handlerFor(hostMounts.mounts, "/api");
    const served = await hostRestHandler(new Request("https://acme.local/api/jobs?team=ml"));
    expect(served.status).toBe(200);
    const rows = JSON.parse(await served.text()) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.title).toBe(ML.title);
    for (const r of rows) expect(String(r._source)).toMatch(/^datarepo:jobs\//);

    // Sanity that this is the same lower-altitude builder the shipped contribution wraps.
    expect(typeof buildRestSurface).toBe("function");
  });

  it("FR-017: a second contribution claiming /api degrades the SHIPPED mount plugin; nothing mounts", async () => {
    // A colliding plugin also claims `/api`. The SHIPPED protocolMountPlugin's server:setup hook runs
    // the SHIPPED conflict gate, throws ProtocolConflictError, and is contained (degraded) by the kernel
    // isolator — so it mounts NOTHING. The mount-reader still runs and observes an empty sink.
    const collidingApi: EverPlugin = {
      name: "@acme/other-api",
      register(reg) {
        reg.get(ProtocolPoint).add({
          path: "/api",
          build: () => (_req: Request) => new Response("{}", { headers: { "content-type": "application/json" } }),
        });
      },
    };
    const { mounts, degraded } = await bootAndCollectMounts([shippedRestPlugin, collidingApi]);
    expect(degraded).toContain("@ever-zero/plugin-protocol-mount");
    expect(mounts).toEqual([]);

    // Pin that the boot degradation IS the conflict gate firing: the same accumulated point, run
    // directly through the SHIPPED mount layer, throws the typed error and mounts nothing.
    const resolved = await bootFromPlugins(
      { root: repoRoot, env: {}, selection: { providers: {}, extensions: [] }, mode: "dev" },
      [shippedRestPlugin, collidingApi],
    );
    const server: MountServerLike = { registry: resolved.registry, mounts: [] };
    expect(() => mountProtocolContributions(server, dataSchema)).toThrow(ProtocolConflictError);
    expect(server.mounts).toEqual([]);
  });
});
