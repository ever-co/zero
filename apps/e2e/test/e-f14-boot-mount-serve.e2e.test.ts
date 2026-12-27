/**
 * E-F14 · BOOT-MOUNT SERVE — REST + MCP + GraphQL + llms.txt served through ONE REAL kernel boot.
 *
 * E-F8 proved each protocol surface serves the grounded records, but it built every handler DIRECTLY
 * (`buildRestSurface(...)`, `mcpContribution(...).build(...)`) — never through a kernel boot. The audit's
 * keystone gap (P2 CR-1/CR-2/CR-3): NOTHING drove `createKernel().boot()` → accumulate on
 * `ProtocolPoint` → conflict gate → `build(dataSchema)` → mount on the running `server.mounts`. So the
 * surfaces were "served only in tests".
 *
 * This closes it. It boots a REAL `@ever-zero/kernel` with the four protocol plugins (each contributing a
 * root-injected, creds-free grounded surface) PLUS the boot-mount layer (`mountProtocolContributions`,
 * the new additive `ProtocolPoint` consumer). The kernel's `server:setup` phase fires the mount hook
 * against the REAL `Server` (carrying the REAL registry with every accumulated contribution); the hook
 * drains the point onto `server.mounts`. The test then dispatches a REAL `Request` to the matching
 * mounted handler per path over ONE on-disk data repo and asserts:
 *
 *   1. REST `/api/jobs?team=ml`, MCP `tools/call list_jobs{team:ml}`, GraphQL `{ jobs(team:"ml") }`,
 *      AND `/llms.txt` ALL serve from the SAME grounded repo — proving 009 FR-008/021 + Acceptance 7
 *      and 025 FR-009/Acceptance 7 through the ACTUAL boot/mount path (not a direct builder call).
 *   2. Acceptance 8 (removal direction): a SECOND boot whose `extensions:` selection omits MCP mounts
 *      no `/mcp` path while the other three still serve — "removed/disabled plugin: surface absent,
 *      others unaffected" at serve time.
 *   3. FR-017 (conflict gate at boot): a boot with TWO plugins both claiming `/api` surfaces a hard
 *      `ProtocolConflictError` rather than silently mounting one.
 *
 * CREDS-FREE: every surface reads the one on-disk repo over `node:fs` through its own default grounded
 * reader/resolver; no model, no network, no DB. proto-rest + llms-txt are imported by relative SOURCE
 * path (their `h3`/static vendors resolve from their own node_modules — the same pattern E-F8 uses);
 * proto-mcp + proto-graphql are package-name deps of this app; the kernel + mount plugin are real.
 */

import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { bootFromPlugins } from "@ever-zero/kernel";
import type { EverPlugin } from "@ever-zero/plugin";
import { ProtocolPoint } from "@ever-zero/plugin";
import { type StandardSchema } from "@ever-zero/core";

// REST + mount layer + llms-txt: vendor-light SOURCE by relative path (matches E-F8).
import {
  buildRestSurface,
  mountProtocolContributions,
  ProtocolConflictError,
  type DataDefinition as RestDataDefinition,
  type FieldDef as RestFieldDef,
  type FetchHandler,
  type Intent as RestIntent,
  type Projection as RestProjection,
  type RestPipeline,
  type MountServerLike,
  type MountedSurface,
} from "../../../packages/plugins/proto-rest/src/index.js";
import {
  buildLlmsTxtHandler,
  localDataRepoContentSource,
} from "../../../packages/plugins/llms-txt/src/index.js";

// MCP + GraphQL: real package-name deps of apps/e2e.
import { mcpContribution, localDataRepoResolver } from "@ever-zero/proto-mcp";
import { buildGraphQLSurface } from "@ever-zero/proto-graphql";

/* ------------------------------------------------------------------ ONE on-disk data repo ----- */

let root: string;
const ROBOTICS = { title: "Robotics Engineer", team: "robotics", location: "remote" } as const;
const ML = { title: "ML Researcher", team: "ml", location: "nyc" } as const;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "ever-ef14-mount-"));
  const jobs = path.join(root, "jobs");
  await fs.mkdir(jobs, { recursive: true });
  await fs.writeFile(path.join(jobs, "robotics-engineer.json"), JSON.stringify(ROBOTICS), "utf8");
  await fs.writeFile(
    path.join(jobs, "ml-researcher.md"),
    `---\ntitle: ${ML.title}\nteam: ${ML.team}\nlocation: ${ML.location}\n---\nWork on grounded retrieval.\n`,
    "utf8",
  );
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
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

/* ----------------------------------------------- root-injected, creds-free grounded surfaces --- */

/** The REST pipeline: resolve via proto-mcp's fs resolver over `root`, lower to agent-json (cf. E-F8). */
function makeRestPipeline(): RestPipeline {
  const resolver = localDataRepoResolver({ root, dataSchema });
  return {
    async resolve(intent: RestIntent): Promise<unknown> {
      const filter = Object.keys(intent.filters).length > 0 ? intent.filters : undefined;
      return resolver.resolve({ collection: intent.collection, ...(filter ? { filter } : {}) });
    },
    render: {
      project(plan: unknown, audience): RestProjection {
        const p = plan as {
          records?: ReadonlyArray<Record<string, unknown>>;
          provenance?: ReadonlyArray<{ uri: string }>;
        };
        const served = (p.records ?? []).map((rec, i) => ({
          ...rec,
          _source: p.provenance?.[i]?.uri ?? `datarepo:jobs/${String(rec.id)}`,
        }));
        return { audience, contentType: "application/json", body: JSON.stringify(served) };
      },
    },
  };
}

/**
 * Build an in-memory `EverPlugin` that registers ONE root-injected protocol contribution on the REAL
 * `ProtocolPoint`. This is exactly what each published proto-* plugin's `register()` does — only the
 * creds-free `root` is injected so the boot serves the test repo. The kernel accumulates these the same
 * way it would the on-disk plugins, then hands them to the mount layer at `server:setup`.
 */
function surfacePlugin(
  name: string,
  path: string,
  build: (def: RestDataDefinition) => FetchHandler,
): EverPlugin {
  return {
    name,
    register(reg) {
      reg.get(ProtocolPoint).add({ path, build: (...args: unknown[]) => build(args[0] as RestDataDefinition) });
    },
  };
}

/** The four root-injected protocol plugins (REST, MCP, GraphQL, llms.txt), built creds-free over `root`. */
function protocolPlugins(): EverPlugin[] {
  return [
    surfacePlugin("@ever-zero/proto-rest", "/api", (def) =>
      buildRestSurface(def, { pipeline: makeRestPipeline() }),
    ),
    surfacePlugin("@ever-zero/proto-mcp", "/mcp", (def) =>
      mcpContribution({ localDataRepo: { root } }).build(def),
    ),
    surfacePlugin("@ever-zero/proto-graphql", "/graphql", (def) =>
      buildGraphQLSurface(def, { localDataRepo: { root } }),
    ),
    surfacePlugin("@ever-zero/llms-txt", "/llms.txt", (def) =>
      buildLlmsTxtHandler(def, localDataRepoContentSource({ root })),
    ),
  ];
}

/**
 * The boot-mount plugin used in the e2e. Its `server:setup` hook runs the REAL
 * {@link mountProtocolContributions} against the kernel's `server` AND records the resulting mounts
 * into the returned closure array, so the test can dispatch Requests to the boot-mounted handlers.
 * (The runtime would drain `server.mounts` into the h3 app; the test inspects it instead.)
 */
function mountCapturePlugin(): { plugin: EverPlugin; mounts: MountedSurface[] } {
  const mounts: MountedSurface[] = [];
  const plugin: EverPlugin = {
    name: "@ever-zero/plugin-protocol-mount",
    hooks: {
      "server:setup": (server): void => {
        const mounted = mountProtocolContributions(server as unknown as MountServerLike, dataSchema);
        mounts.push(...mounted);
      },
    },
  };
  return { plugin, mounts };
}

/* --------------------------------------------------------------------- helpers (per surface) --- */

const KERNEL_OPTS = (extensions: string[]) => ({
  root: "/virtual-ef14",
  env: {},
  selection: { providers: {}, extensions },
});

/** Find a boot-mounted handler by its mount path. */
function handlerFor(mounts: readonly MountedSurface[], p: string): FetchHandler {
  const m = mounts.find((x) => x.path === p);
  if (!m) throw new Error(`no boot-mounted handler at ${p}; mounted: ${mounts.map((x) => x.path).join(",")}`);
  return m.handler;
}

async function mcpRpc(
  handler: FetchHandler,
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

describe("E-F14 · ONE kernel boot mounts REST + MCP + GraphQL + llms.txt; all serve one grounded repo", () => {
  it("boots, runs the conflict gate, mounts all four surfaces, and each serves the SAME grounded truth", async () => {
    const { plugin: mount, mounts } = mountCapturePlugin();
    // Default selection (extensions: []) ⇒ every plugin's register() runs; the mount hook fires last.
    const resolved = await bootFromPlugins(KERNEL_OPTS([]), [...protocolPlugins(), mount]);

    // Boot was clean — nothing degraded (a thrown register/setup would attribute + degrade).
    expect(resolved.degraded).toEqual([]);

    // The boot-mount layer drained the point: REST + MCP + GraphQL + llms.txt (×2 paths) are mounted.
    const paths = mounts.map((m) => m.path).sort();
    expect(paths).toEqual(["/api", "/graphql", "/llms-full.txt", "/llms.txt", "/mcp"]);

    // (1) REST `/api/jobs?team=ml` over the boot-mounted handler → the single grounded ML row.
    const rest = handlerFor(mounts, "/api");
    const restRes = await rest(new Request("https://acme.local/api/jobs?team=ml"));
    expect(restRes.status).toBe(200);
    const restRows = JSON.parse(await restRes.text()) as Array<Record<string, unknown>>;
    expect(restRows).toHaveLength(1);
    expect(restRows[0]!.title).toBe(ML.title);

    // (2) MCP `tools/call list_jobs{team:ml}` over the boot-mounted handler → the SAME grounded row.
    const mcp = handlerFor(mounts, "/mcp");
    const mcpCall = await mcpRpc(mcp, "tools/call", { name: "list_jobs", arguments: { team: "ml" } }, 2);
    expect(mcpCall.result?.isError ?? false).toBe(false);
    const mcpRows = (JSON.parse(mcpToolText(mcpCall)).records ?? []) as Array<Record<string, unknown>>;
    expect(mcpRows).toHaveLength(1);
    expect(mcpRows[0]!.title).toBe(ML.title);

    // (3) GraphQL `{ jobs(team:"ml") }` over the boot-mounted handler → the SAME grounded row.
    const graphql = handlerFor(mounts, "/graphql");
    const gqlRes = await graphql(
      new Request("https://acme.local/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: `{ jobs(team: "ml") { title team location } }` }),
      }),
    );
    const gqlRows = ((JSON.parse(await gqlRes.text()) as any).data?.jobs ?? []) as Array<Record<string, unknown>>;
    expect(gqlRows).toHaveLength(1);

    // The grounded truth is byte-identical across the three transports after normalization.
    const want = normalize([ML]);
    expect(normalize(restRows)).toBe(want);
    expect(normalize(mcpRows)).toBe(want);
    expect(normalize(gqlRows)).toBe(want);

    // (4) llms.txt — the FOURTH surface FR-018 names — is mounted through the SAME boot and serves a
    // grounded Markdown index that references the SAME `jobs` collection the other three serve records
    // from (CR-3: convergence, not byte-identity — llms.txt is a discovery index, not the record set).
    const llms = handlerFor(mounts, "/llms.txt");
    const llmsRes = await llms(new Request("https://acme.local/llms.txt"));
    expect(llmsRes.status).toBe(200);
    expect(llmsRes.headers.get("content-type")).toContain("text/plain");
    const llmsBody = await llmsRes.text();
    expect(llmsBody.toLowerCase()).toContain("jobs"); // the collection every surface agrees on

    // And `/llms-full.txt` (the second path of the one contribution) is mounted + serves through boot.
    const llmsFull = handlerFor(mounts, "/llms-full.txt");
    const fullRes = await llmsFull(new Request("https://acme.local/llms-full.txt"));
    expect(fullRes.status).toBe(200);
    expect((await fullRes.text()).toLowerCase()).toContain("jobs");
  });

  it("Acceptance 8 (removal): a boot whose selection omits MCP mounts no /mcp; the other three still serve", async () => {
    const { plugin: mount, mounts } = mountCapturePlugin();
    // `extensions:` enables only REST + GraphQL + llms.txt (by their discriminating name tokens); the
    // MCP plugin's register() is GATED OUT, so its /mcp contribution never reaches the registry. The
    // mount hook (a hook, not a contribution) still fires and drains whatever DID register.
    const resolved = await bootFromPlugins(
      KERNEL_OPTS(["rest", "graphql", "llms-txt"]),
      [...protocolPlugins(), mount],
    );
    expect(resolved.degraded).toEqual([]);

    const paths = mounts.map((m) => m.path).sort();
    // /mcp is ABSENT (disabled plugin: surface gone); the other three surfaces are present + serve.
    expect(paths).toEqual(["/api", "/graphql", "/llms-full.txt", "/llms.txt"]);
    expect(paths).not.toContain("/mcp");

    // The surviving surfaces are unaffected — REST + GraphQL still serve the grounded ML row.
    const rest = handlerFor(mounts, "/api");
    const restRows = JSON.parse(await (await rest(new Request("https://acme.local/api/jobs?team=ml"))).text());
    expect(restRows).toHaveLength(1);
    const graphql = handlerFor(mounts, "/graphql");
    const gqlRes = await graphql(
      new Request("https://acme.local/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: `{ jobs(team: "ml") { title } }` }),
      }),
    );
    expect(((JSON.parse(await gqlRes.text()) as any).data?.jobs ?? []).length).toBe(1);
  });

  it("FR-017 (conflict at boot): two plugins both claiming /api surface a ProtocolConflictError, mounting nothing", async () => {
    const { plugin: mount, mounts } = mountCapturePlugin();
    // A SECOND plugin also claims `/api` — the boot-mount conflict gate must reject it deterministically.
    const collidingApi = surfacePlugin(
      "@acme/other-api",
      "/api",
      () => (_req: Request) => new Response("{}", { headers: { "content-type": "application/json" } }),
    );
    // The kernel isolator contains a throwing server:setup hook and attributes it (FR-017): the mount
    // plugin degrades rather than mounting one of the colliding surfaces. Nothing is mounted.
    const resolved = await bootFromPlugins(KERNEL_OPTS([]), [...protocolPlugins(), collidingApi, mount]);

    // The mount hook threw a ProtocolConflictError → the mount plugin is degraded (contained), and the
    // captured mounts array stays EMPTY (the gate ran before any handler was committed).
    expect(resolved.degraded).toContain("@ever-zero/plugin-protocol-mount");
    expect(mounts).toEqual([]);

    // Sanity: the same conflict, run directly through the mount layer, throws the typed error — pinning
    // that the boot degradation above is the conflict gate firing (not some unrelated failure).
    const directRegistry = (resolved.registry as unknown as { contributions: Function });
    expect(typeof directRegistry.contributions).toBe("function");
    const server: MountServerLike = { registry: resolved.registry, mounts: [] };
    expect(() => mountProtocolContributions(server, dataSchema)).toThrow(ProtocolConflictError);
    expect(server.mounts).toEqual([]);
  });
});
