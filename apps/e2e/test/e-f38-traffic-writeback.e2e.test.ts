/**
 * E-F38 · TRAFFIC WRITE-BACK over the REAL git data-plane — `Runtime.persistTraffic` commits the
 * `.ever/traffic/` artifact through `@ever-zero/git-generic`'s `IsomorphicDataPlane`, reads it back, ranks
 * the prebake head from the committed file, and REVERTS the commit to restore the prior head.
 * Feature 012-traffic-prerender (§8.1, FR-003/004/011, NFR-002/003, Constitution P1/P8).
 *
 * The `rollupTraffic()` engine produces the artifact OBJECT; the runtime deliberately punts the WRITE
 * to "the kernel/GitProvider." `Runtime.persistTraffic(commit)` is the additive bridge: it rolls up
 * live demand, lowers it to a facts-only `CommitInput` (`artifactToCommit`), and hands it to a commit
 * PORT — without the runtime importing any git vendor (the `CommitPort` shape is structurally
 * byte-compatible with `@ever-zero/git-core`, Constitution P8). NOTHING else drives that bridge end-to-end
 * against the REAL universal data-plane the framework ships:
 *
 *   1. SERVE skewed demand on a real `createRuntime().handle()` (kit-html body, no model) → /jobs hot.
 *   2. PERSIST — `runtime.persistTraffic((input) => plane.commit(input))` writes `.ever/traffic/
 *      rollup.json` as ONE reviewable commit (a real 40-char sha; a `.json` FACT clears the facts-only
 *      gate). The committed bytes parse + STRICT-validate as a TrafficArtifact (FR-003).
 *   3. READ BACK — `plane.readBlob(...)` returns the byte-identical committed file; `readCommittedArtifact`
 *      validates it and `selectPrebakeTargets` ranks the SAME head as the in-memory rollup (the disk
 *      source the warm path reads, FR-004/005).
 *   4. REVERT — a second rollup commits a DIFFERENT head; restoring the prior artifact bytes as a new
 *      commit (a content-level `git revert` of the traffic commit) brings the prior head back — the
 *      reversible-commit guarantee (FR-011), proven on real git history.
 *
 * CREDS-FREE + OFFLINE: the repo is a local `git.init` working dir; commit + read are pure-fs
 * isomorphic-git over `node:fs` — NO remote, NO push, NO network, NO credential (Principle 4). A
 * throwing `http`/`auth` proves the path never reaches the wire or a secret. Import note (see E-F10):
 * `@ever-zero/git-generic` is not a name dep of this app, so its public data-plane surface is imported by
 * relative path and its `isomorphic-git` vendor resolves through the git-generic package's own edge.
 */

import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import * as nodeFs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

// --- Real @ever-zero/core contracts + constructors (the kernel boot shape, mirroring E-F27) ---
import {
  AgentProviderRef,
  GroundingProviderRef,
  makeOutput,
  makeSourceRef,
  type AgentProvider,
  type GroundingProvider,
  type Output,
  type PlanNode,
  type SourceRef,
  type StandardSchema,
} from "@ever-zero/core";
import { definePlugin, type EverPlugin } from "@ever-zero/plugin";
import { bootFromPlugins } from "@ever-zero/kernel";

// --- Real @ever-zero/runtime: the fixed pipeline + the NEW write-back surface (CR-1) ---
import {
  createRuntime,
  createDefaultCache,
  readCommittedArtifact,
  selectPrebakeTargets,
  safeValidateArtifact,
  StrictTrafficArtifactSchema,
  type Audience,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type Runtime,
  type Transformer,
} from "@ever-zero/runtime";

// --- Real @ever-zero/kit-html: lower the catalog-agnostic IR to inert HTML (the served body is genuine) ---
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";

// --- The REAL universal data-plane the framework ships (vendor-light git-generic SOURCE; see note) ---
import {
  IsomorphicDataPlane,
  DEFAULT_AUTHOR,
  type GitAuth,
  type GitFs,
  type GitHttp,
} from "../../../packages/plugins/git-generic/src/index.js";

const HOST = "https://site.local";
const MANIFEST: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/jobs", parameterized: false },
    { pattern: "/about", parameterized: false },
    { pattern: "/tail", parameterized: false },
  ],
};

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..", "..");

/** The SAME `isomorphic-git` instance the data-plane drives (resolved through git-generic's edge). */
let git: typeof import("isomorphic-git");
beforeAll(async () => {
  const ggSrc = path.join(REPO_ROOT, "packages", "plugins", "git-generic", "src", "_resolver.cjs");
  const ggRequire = createRequire(pathToFileURL(ggSrc).href);
  const mod = (await import(pathToFileURL(ggRequire.resolve("isomorphic-git")).href)) as unknown as {
    default?: typeof import("isomorphic-git");
  } & typeof import("isomorphic-git");
  git = typeof mod.init === "function" ? mod : (mod.default as typeof import("isomorphic-git"));
  if (typeof git.init !== "function") throw new Error("could not load isomorphic-git init() from the git-generic edge");
});

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-wb", validate: (value: unknown) => ({ value }) },
};

function pageIr(label: string): PlanNode {
  return { type: "Page", props: { label }, children: [{ type: "Prose", props: { text: `c ${label}` } }] };
}

function makeMockAgent(): AgentProvider {
  const output: Output = makeOutput({ plan: pageIr("page"), schema: passthroughSchema });
  return {
    async generate() {
      return output;
    },
    async *stream() {
      yield "<section>" as unknown as never;
      yield {
        ir: pageIr("page"),
        provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
        links: [],
      } as RenderPlan as unknown as never;
    },
  };
}

function makeMockGrounding(): GroundingProvider {
  return {
    async retrieve(): Promise<SourceRef[]> {
      return [makeSourceRef({ id: "datarepo:facts/fact-1.md", uri: "datarepo:facts/fact-1.md", snippet: "f" })];
    },
  };
}

function kitHtmlRenderEngine(): RenderEngine {
  return {
    kitVersion: "1.0.0",
    project(plan: RenderPlan, audience: Audience): Projection {
      const uiPlan: UIPlan = {
        root: nodeFromCore(plan.ir as PlanNode),
        catalogId: "ever.kit-html.default",
        catalogVersion: "1.0.0",
      };
      const { html } = renderHtml(uiPlan);
      const contentType = audience === "agent-json" ? "application/json; charset=utf-8" : "text/html; charset=utf-8";
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(html));
          controller.close();
        },
      });
      return { body, contentType };
    },
  };
}

function stubTransformer(): Transformer {
  return { async compile(source: string) { return { module: source, integrity: `sha256-${source.length}` }; } };
}

function makeFixturePlugin(): EverPlugin {
  return definePlugin({
    name: "@ever-zero/e2e-wb-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeMockAgent() },
      { ref: GroundingProviderRef, impl: makeMockGrounding() },
    ],
  });
}

/** Real kernel boot → resolve providers ONCE → assemble the runtime (the real product wiring). */
async function bootRuntime(): Promise<Runtime> {
  const resolved = await bootFromPlugins(
    { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
    [makeFixturePlugin()] as unknown as Parameters<typeof bootFromPlugins>[1],
  );
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;
  const providers: ResolvedProviders = {
    agent,
    grounding,
    cache: createDefaultCache(),
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
  };
  return createRuntime(providers, { manifest: MANIFEST, trafficArtifactPath: ".ever/traffic/" });
}

/** A never-called HTTP client — the local commit/read path is OFFLINE; a wire reach fails loudly. */
const throwingHttp: GitHttp = {
  request: () => {
    throw new Error("E-F38 must be OFFLINE: isomorphic-git http was called (no clone/pull/push here)");
  },
} as unknown as GitHttp;

/** A credential handle whose token/https THROW — the local data-plane is creds-free (FR-020). */
const noCreds: GitAuth = {
  token: () => {
    throw new Error("no token: local data-plane is creds-free");
  },
  webhookSecret: () => {
    throw new Error("no webhook secret on the local floor");
  },
  https: () => {
    throw new Error("no https credential: local data-plane is creds-free");
  },
};

const AUTHOR = { ...DEFAULT_AUTHOR };
const ARTIFACT_PATH = ".ever/traffic/rollup.json";

describe("E-F38 · traffic write-back over the real git data-plane (persist → read → rank → revert)", () => {
  let dir: string;
  let runtime: Runtime;
  let plane: IsomorphicDataPlane;

  async function serve(route: string): Promise<void> {
    const res = await runtime.handle(new Request(`${HOST}${route}`));
    await res.text().catch(() => {});
  }

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef38-"));
    await git.init({ fs: nodeFs as unknown as GitFs as never, dir, defaultBranch: "main" });
    runtime = await bootRuntime();
    plane = new IsomorphicDataPlane({
      dir,
      fs: nodeFs as unknown as GitFs,
      http: throwingHttp,
      auth: noCreds,
      author: AUTHOR,
    });
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("persistTraffic commits a facts-only .ever/traffic/ artifact that reads back + ranks the head (FR-003/004)", async () => {
    // 1 · SERVE skewed demand — /jobs hot, /about warm, /tail never (the head should be /jobs > /about).
    for (let i = 0; i < 5; i++) await serve("/jobs");
    for (let i = 0; i < 2; i++) await serve("/about");

    // The in-memory rollup is the head the warm path would bake without any disk round-trip.
    const inMemory = selectPrebakeTargets(await runtime.rollupTraffic(), MANIFEST).map((t) => t.route);
    expect(inMemory[0]).toBe("/jobs");
    expect(inMemory).not.toContain("/tail");

    // 2 · PERSIST through the REAL data-plane — the runtime never names a git vendor; we pass the port.
    const result = await runtime.persistTraffic((input) => plane.commit(input));
    expect(result.sha).toMatch(/^[0-9a-f]{40}$/); // a real git commit sha
    expect(result.dataVersion.hash).toMatch(/^[0-9a-f]{64}$/); // the tree-oid-derived dataVersion (FR-008)
    // The commit is real history: isomorphic-git resolves `main` to the sha we got back.
    const head = await git.resolveRef({ fs: nodeFs as unknown as GitFs as never, dir, ref: "main" });
    expect(head).toBe(result.sha);

    // 3 · READ BACK — the committed file's bytes parse + STRICT-validate as a TrafficArtifact (FR-003).
    const blob = await plane.readBlob("main", ARTIFACT_PATH);
    const committedJson = JSON.parse(new TextDecoder().decode(blob.bytes));
    expect(safeValidateArtifact(committedJson, StrictTrafficArtifactSchema).ok).toBe(true);

    const read = readCommittedArtifact(blob.bytes);
    expect(read.ok).toBe(true);
    if (!read.ok) return;

    // The head ranked from the COMMITTED file matches the in-memory rollup (the disk source, FR-004/005).
    const fromDisk = selectPrebakeTargets(read.artifact, MANIFEST).map((t) => t.route);
    expect(fromDisk).toEqual(inMemory);
    expect(read.artifact.routes.find((r) => r.route === "/jobs")!.requestCount).toBe(5);
    expect(read.artifact.routes.find((r) => r.route === "/tail")).toBeUndefined();
  });

  it("REVERTING the traffic commit restores the prior head (reversible commit, FR-011)", async () => {
    // CYCLE 1 — /jobs dominates. Commit the artifact and capture its exact committed bytes (the "good" state).
    for (let i = 0; i < 8; i++) await serve("/jobs");
    await serve("/about");
    await runtime.persistTraffic((input) => plane.commit(input));
    const goodBytes = (await plane.readBlob("main", ARTIFACT_PATH)).bytes;
    const goodHead = selectPrebakeTargets(
      (readCommittedArtifact(goodBytes) as { ok: true; artifact: import("@ever-zero/runtime").TrafficArtifact }).artifact,
      MANIFEST,
      1,
    ).map((t) => t.route);
    expect(goodHead).toEqual(["/jobs"]);

    // CYCLE 2 — a fresh runtime where /tail goes viral: a BAD rollup commits a different, unwanted head.
    runtime = await bootRuntime();
    for (let i = 0; i < 20; i++) await serve("/tail");
    await serve("/jobs");
    const badCommit = await runtime.persistTraffic((input) => plane.commit(input));
    expect(badCommit.sha).toMatch(/^[0-9a-f]{40}$/);
    const badHead = selectPrebakeTargets(
      (readCommittedArtifact((await plane.readBlob("main", ARTIFACT_PATH)).bytes) as {
        ok: true;
        artifact: import("@ever-zero/runtime").TrafficArtifact;
      }).artifact,
      MANIFEST,
      1,
    ).map((t) => t.route);
    expect(badHead).toEqual(["/tail"]); // the unwanted head landed on main

    // REVERT — a content-level `git revert` of the traffic commit: re-commit the PRIOR artifact bytes
    // as a new reviewable commit through the same data-plane (FR-011, the reversible-commit guarantee).
    const revert = await plane.commit({
      files: [{ path: ARTIFACT_PATH, bytes: goodBytes }],
      message: `revert(traffic): restore prior demand rollup (reverts ${badCommit.sha.slice(0, 7)})`,
      author: AUTHOR,
    });
    expect(revert.sha).toMatch(/^[0-9a-f]{40}$/);

    // The committed file is byte-identical to the good state again → the prior head is restored.
    const restoredBytes = (await plane.readBlob("main", ARTIFACT_PATH)).bytes;
    expect(Buffer.from(restoredBytes).equals(Buffer.from(goodBytes))).toBe(true);
    const restored = readCommittedArtifact(restoredBytes);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(selectPrebakeTargets(restored.artifact, MANIFEST, 1).map((t) => t.route)).toEqual(goodHead);
    }
    // Two full kernel boots + several real isomorphic-git commits + a revert over node:fs make this the
    // heaviest git-bound case in the file; under full-suite parallel load on Windows it can exceed the 5s
    // default (the work itself completes in <1s in isolation), so give it a generous explicit timeout.
  }, 30_000);

  it("a corrupt committed artifact degrades to a safe read (never throws on bad telemetry, D4)", async () => {
    // Commit a FOREIGN .json under the artifact path (valid JSON, wrong shape) directly via the data-plane.
    await plane.commit({
      files: [{ path: ARTIFACT_PATH, bytes: new TextEncoder().encode('{"not":"an artifact"}\n') }],
      message: "chore: a foreign file at the artifact path",
      author: AUTHOR,
    });
    const blob = await plane.readBlob("main", ARTIFACT_PATH);
    const read = readCommittedArtifact(blob.bytes);
    // The prebaker reading this degrades to a typed failure (→ empty head), never a thrown build error.
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.reason).toBe("schema-invalid");
  });
});
