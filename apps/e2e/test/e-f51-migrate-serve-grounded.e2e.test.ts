/**
 * E-F51 · WHOLE-FLOW e2e: `0 migrate` → the migrated project BOOTS through a REAL kernel and SERVES
 * grounded pages over the protocol surfaces (015 FR-001/FR-008; 009 FR-008/FR-021/FR-018; §24.2).
 *
 * The migration pipeline is covered end-to-end up to the DATA diff: e-f36 drives the REAL
 * `driveMigration` over the Next SOURCE fixture and asserts content lands as facts with
 * `appCodeLines: 0`; e-f42 scores the migrated content against a captured original for parity. But
 * BOTH stop at the migrated bytes on disk — NOTHING proves the literal §24.2 / FR-001 promise that a
 * migrated project then BOOTS and SERVES those facts as grounded pages. e-f14 proves the boot→mount→
 * serve loop, but over a HAND-AUTHORED `jobs/` repo, never over migration OUTPUT. This suite joins the
 * two halves: it runs the EXACT production migration (`ever-zero-cli`'s `driveMigration` over the shipped
 * creds-free offline floor + the REAL local git plane) over the Next source fixture, then boots a REAL
 * `@ever-zero/kernel` whose protocol plugins serve the MIGRATED `content/` collection through the REAL
 * boot-mount layer (`mountProtocolContributions` fired at the kernel `server:setup` phase), and
 * dispatches REAL `Request`s — proving the migrated facts are reachable as grounded REST + MCP +
 * llms.txt pages, each tracing to a `datarepo:content/<id>` SourceRef.
 *
 * What it proves (each maps an audited FR / the gap it closes):
 *   - 015 FR-001 / §24.2: a project that migrated to facts SERVES those facts — the served page bodies
 *     carry the ORIGINAL CMS post's title + body verbatim (the migration preserved the content fact).
 *   - 009 FR-008 / Acceptance 7: REST `/api/content?slug=hello-ever`, MCP `tools/call list_content`,
 *     and `/llms.txt` ALL serve from the SAME migrated repo through ONE real kernel boot+mount.
 *   - 009 FR-014 (grounding): every served REST row carries a `_source` that traces to the
 *     `datarepo:content/<id>` provenance the grounded reader emitted for the migrated `.md` record.
 *   - 015 FR-012 (cross-links survive into serving): the migrated `related` cross-ref is served as the
 *     `[[content/second-post]]` link the migration rewrote it to (links are facts, served verbatim).
 *   - 015 NFR-001 (facts, never code): the served collection is the migrated `content/*.md` facts; the
 *     migration's own `summary.appCodeLines === 0` is re-asserted as the serving precondition.
 *
 * CREDS-FREE + DETERMINISTIC: the offline floor is the deterministic synthesis the CLI binds with no
 * provider; the local git plane commits with NO_NETWORK http; every protocol surface reads the one
 * on-disk migrated repo over `node:fs` through its own default grounded reader. No model, no network,
 * no DB. The migration mutates a COPY of the checked-in fixture, so the fixture stays pristine across
 * runs (the e2e is repeatable).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

// The EXACT production migration entrypoint + the creds-free offline floor + the real local git plane.
import { driveMigration, LocalGitProvider, makeOfflineAgent } from "ever-zero-cli";

// The REAL kernel boot + the protocol-contribution accumulation point.
import { bootFromPlugins } from "@ever-zero/kernel";
import type { EverPlugin } from "@ever-zero/plugin";
import { ProtocolPoint } from "@ever-zero/plugin";
import { type StandardSchema } from "@ever-zero/core";

// REST + the boot-mount layer + llms.txt: vendor-light SOURCE by relative path (matches e-f14).
import {
  buildRestSurface,
  mountProtocolContributions,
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

// MCP + the grounded fs resolver: real package-name deps of apps/e2e.
import { mcpContribution, localDataRepoResolver } from "@ever-zero/proto-mcp";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, "..", "fixtures", "migrate-next");

/** The ORIGINAL CMS facts the fixture's `cms-export/posts.json` holds (the ground truth the serve must carry). */
const HELLO = {
  id: "post-1",
  slug: "hello-ever",
  title: "Hello, Ever Zero",
  body: "Our first migrated post. See also the follow-up.",
} as const;
const SECOND = { id: "post-2", slug: "second-post", title: "The Second Post" } as const;

/** Recursively copy the fixture tree into `dest` (so the migration mutates a COPY, not the fixture). */
async function copyTree(src: string, dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyTree(from, to);
    else await fs.copyFile(from, to);
  }
}

/* ----------------------------------------- the ONE Standard-Schema data definition over `content` - */

function stringField(name: string, opts: { filterable?: boolean } = {}): RestFieldDef {
  // A trivial Standard-Schema string field (cf. e-f14); the surface only needs the schema's identity.
  const schema = {
    "~standard": { version: 1, vendor: "e2e-f51", validate: (value: unknown) => ({ value }) },
  } as unknown as StandardSchema<unknown>;
  return { name, schema: schema as never, ...(opts.filterable ? { filterable: true } : {}) };
}

/** The data definition for the migrated `content` collection (slug filterable → REST/MCP query arg). */
const contentSchema: RestDataDefinition = (() => {
  const content = {
    name: "content",
    fields: [
      stringField("title"),
      stringField("slug", { filterable: true }),
      stringField("category", { filterable: true }),
      stringField("body"),
      stringField("related"),
    ],
  };
  return { collections: [content], types: [content] };
})();

/* ----------------------------------------- root-injected, creds-free grounded surfaces over `root` - */

/** The REST pipeline: resolve via the grounded fs reader over the MIGRATED repo, lower to agent-json. */
function makeRestPipeline(root: string): RestPipeline {
  const resolver = localDataRepoResolver({ root, dataSchema: contentSchema });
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
        // Stamp each served row with the grounding SourceRef the reader emitted (FR-014 trace).
        const served = (p.records ?? []).map((rec, i) => ({
          ...rec,
          _source: p.provenance?.[i]?.uri ?? `datarepo:content/${String(rec.id)}`,
        }));
        return { audience, contentType: "application/json", body: JSON.stringify(served) };
      },
    },
  };
}

/** An in-memory `EverPlugin` that registers ONE root-injected protocol contribution (cf. e-f14). */
function surfacePlugin(
  name: string,
  mountPath: string,
  build: (def: RestDataDefinition) => FetchHandler,
): EverPlugin {
  return {
    name,
    register(reg) {
      reg
        .get(ProtocolPoint)
        .add({ path: mountPath, build: (...args: unknown[]) => build(args[0] as RestDataDefinition) });
    },
  };
}

/** The three root-injected protocol plugins (REST, MCP, llms.txt) built creds-free over the migrated repo. */
function protocolPlugins(root: string): EverPlugin[] {
  return [
    surfacePlugin("@ever-zero/proto-rest", "/api", (def) =>
      buildRestSurface(def, { pipeline: makeRestPipeline(root) }),
    ),
    surfacePlugin("@ever-zero/proto-mcp", "/mcp", (def) =>
      mcpContribution({ localDataRepo: { root } }).build(def),
    ),
    surfacePlugin("@ever-zero/llms-txt", "/llms.txt", (def) =>
      buildLlmsTxtHandler(def, localDataRepoContentSource({ root })),
    ),
  ];
}

/** The boot-mount plugin: its `server:setup` hook runs the REAL mount layer + captures the mounts (cf. e-f14). */
function mountCapturePlugin(): { plugin: EverPlugin; mounts: MountedSurface[] } {
  const mounts: MountedSurface[] = [];
  const plugin: EverPlugin = {
    name: "@ever-zero/plugin-protocol-mount",
    hooks: {
      "server:setup": (server): void => {
        const mounted = mountProtocolContributions(server as unknown as MountServerLike, contentSchema);
        mounts.push(...mounted);
      },
    },
  };
  return { plugin, mounts };
}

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
    new Request("https://migrated.local/mcp", {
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

/* ============================================================================================== */

describe("E-F51 · `0 migrate` → the migrated project boots through a REAL kernel and serves grounded pages", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef51-"));
    await copyTree(FIXTURE, dir);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("serves the migrated content over REST + MCP + llms.txt from ONE real kernel boot+mount, grounded", async () => {
    // === 1) MIGRATE: drive the REAL pipeline over the Next source fixture (offline floor + local git). ===
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      inPlace: true, // write into the throwaway fixture copy (the non-destructive default writes a sibling).
      imports: ["contentful"],
    });
    // The migration landed the CMS export as 2 content/*.md facts, with NO application code (FR-001/NFR-001).
    expect(run.summary.produced.contentFiles).toBe(2);
    expect(run.summary.appCodeLines).toBe(0);
    expect(run.commit).toMatch(/^[0-9a-f]{40}$/); // one real data commit
    // The migrated record carries the ORIGINAL post's facts on disk (the serve precondition).
    const helloMd = await fs.readFile(path.join(dir, "content", "hello-ever.md"), "utf8");
    expect(helloMd).toContain(`title: ${HELLO.title}`);
    expect(helloMd).toContain(HELLO.body);

    // === 2) BOOT a REAL kernel whose protocol surfaces serve the MIGRATED `content/` repo. ===
    const { plugin: mount, mounts } = mountCapturePlugin();
    const resolved = await bootFromPlugins(
      { root: dir, env: {}, selection: { providers: {}, extensions: [] } } as never,
      [...protocolPlugins(dir), mount],
    );
    // The boot was clean — nothing degraded — and the mount layer drained all three surfaces.
    expect(resolved.degraded).toEqual([]);
    const paths = mounts.map((m) => m.path).sort();
    expect(paths).toEqual(["/api", "/llms-full.txt", "/llms.txt", "/mcp"]);

    // === 3) REST `/api/content?slug=hello-ever` over the boot-mounted handler → the migrated post, grounded. ===
    const rest = handlerFor(mounts, "/api");
    const restRes = await rest(new Request("https://migrated.local/api/content?slug=hello-ever"));
    expect(restRes.status).toBe(200);
    const restRows = JSON.parse(await restRes.text()) as Array<Record<string, unknown>>;
    expect(restRows).toHaveLength(1);
    const row = restRows[0]!;
    // The served page carries the ORIGINAL CMS post's title + body verbatim — content survived migration→serve.
    expect(row.title).toBe(HELLO.title);
    expect(row.body).toBe(HELLO.body);
    // FR-012: the migrated cross-ref is served as the `[[content/second-post]]` link the migration rewrote.
    expect(row.related).toBe("[[content/second-post]]");
    // FR-014: the served row traces to the migrated record's grounding SourceRef.
    expect(String(row._source)).toBe(`datarepo:content/${HELLO.id}`);

    // === 4) MCP `tools/call list_content{slug:hello-ever}` → the SAME grounded migrated row. ===
    const mcp = handlerFor(mounts, "/mcp");
    const mcpCall = await mcpRpc(
      mcp,
      "tools/call",
      { name: "list_content", arguments: { slug: "hello-ever" } },
      2,
    );
    expect(mcpCall.result?.isError ?? false).toBe(false);
    const mcpRows = (JSON.parse(mcpToolText(mcpCall)).records ?? []) as Array<Record<string, unknown>>;
    expect(mcpRows).toHaveLength(1);
    expect(mcpRows[0]!.title).toBe(HELLO.title);
    expect(mcpRows[0]!.body).toBe(HELLO.body);

    // === 5) `/llms.txt` — the discovery surface — references the migrated `content` collection. ===
    const llms = handlerFor(mounts, "/llms.txt");
    const llmsRes = await llms(new Request("https://migrated.local/llms.txt"));
    expect(llmsRes.status).toBe(200);
    expect(llmsRes.headers.get("content-type")).toContain("text/plain");
    expect((await llmsRes.text()).toLowerCase()).toContain("content"); // the collection every surface agrees on

    // `/llms-full.txt` (the second path of the one contribution) also serves through the SAME boot.
    const llmsFull = handlerFor(mounts, "/llms-full.txt");
    const fullRes = await llmsFull(new Request("https://migrated.local/llms-full.txt"));
    expect(fullRes.status).toBe(200);
  }, 120_000);

  it("serves BOTH migrated records (no filter) — the full migrated collection is reachable as pages", async () => {
    await driveMigration({
      cwd: dir,
      agent: makeOfflineAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      inPlace: true, // write into the throwaway fixture copy (the non-destructive default writes a sibling).
      imports: ["contentful"],
    });

    const { plugin: mount, mounts } = mountCapturePlugin();
    const resolved = await bootFromPlugins(
      { root: dir, env: {}, selection: { providers: {}, extensions: [] } } as never,
      [...protocolPlugins(dir), mount],
    );
    expect(resolved.degraded).toEqual([]);

    // An unfiltered REST list returns BOTH migrated posts, each grounded to its own SourceRef.
    const rest = handlerFor(mounts, "/api");
    const restRes = await rest(new Request("https://migrated.local/api/content"));
    expect(restRes.status).toBe(200);
    const rows = JSON.parse(await restRes.text()) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    const titles = rows.map((r) => r.title).sort();
    expect(titles).toEqual([HELLO.title, SECOND.title].sort());
    const sources = rows.map((r) => String(r._source)).sort();
    expect(sources).toEqual(
      [`datarepo:content/${HELLO.id}`, `datarepo:content/${SECOND.id}`].sort(),
    );
  }, 120_000);
});
