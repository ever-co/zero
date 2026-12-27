/**
 * E-F9 · DEPLOY LIFECYCLE via the deploy-node TARGET — BAKE → BOOT → FETCH, joined (§32, FR-012).
 *
 * E-F2 (`e-f2-scaffold-init-build-serve.e2e.test.ts`) drives `0 build`'s bake SEAM: it calls the raw
 * `bakeNitroBundle(...)` the default `bakeViaDeployNode` seam dynamic-imports, then hand-spawns the
 * baked `server/index.mjs` itself. It stops at the bake function — it never goes through the
 * `@ever-zero/deploy-node` DeployTarget that `0 deploy` / `/deploy` actually invoke (FR-012, §32).
 *
 * This test is the deploy-node TARGET analogue: it drives the SAME `NodeDeployTarget` the kernel
 * binds behind `DeployTargetRef` the whole way — the way an operator's `0 deploy` reaches it —
 * proving the deploy-node plugin produces a RUNNABLE artifact, not merely a description:
 *
 *   1. BAKE — `target.deploy(ctx)` with bake-on-deploy enabled runs the REAL `@ever-zero/deploy-node`
 *      Nitro pipeline (createNitro → prepare → copyPublicAssets → build) for the resolved preset,
 *      BAKING a deployable `<outputDir>/server/index.mjs` web-standard bundle to disk plus the
 *      committed Tier-0 heads into `<outputDir>/public` (a genuine multi-second Rollup build).
 *   2. PACKAGE — the target stages the deployable layout on disk: the prebaked Tier-0 head in the
 *      static public dir (byte-for-byte from the committed artifact), the spawnable server entry,
 *      and a committed-only `ever-deploy.json` manifest (no DB read — FR-013).
 *   3. BOOT — the target's `ship()` local-start seam SPAWNS the baked bundle as a REAL long-running
 *      child process, waits until it is actually LISTENING, and exposes the REAL bound URL (host:port)
 *      it serves on (NFR-006) via `target.runningServer` — not a configured constant.
 *   4. FETCH — a real HTTP request hits the booted target: a KNOWN route returns a real 200 carrying
 *      the EXACT committed Tier-0 head bytes from the baked static dir (FR-010), and an UNKNOWN route
 *      returns a real 404 from the booted node-server (the artifact behaves correctly, not just exists).
 *
 * It also exercises the two underlying TARGET seams directly — `bakeNitroBundle` (the BAKE seam) and
 * `startLocalNitroServer` (the LOCAL START seam) — to assert, independent of the high-level `deploy()`
 * orchestration, that the baked files exist on disk and the booted bundle serves the baked head while
 * 404-ing an unknown path. Same bake, same boot, asserted at both altitudes.
 *
 * CREDS-FREE: every step is purely local — a Rollup build over a scaffold derived solely from the
 * committed artifact, then spawning that already-built bundle on a loopback port. No production DB, no
 * network egress beyond binding 127.0.0.1, no model key (FR-013, Principle 4). The genuinely
 * privileged remote launch (`EVER_NODE_DEPLOY_HOOK`) stays env-gated and is NOT touched here.
 *
 * Import note: the deploy-node TARGET (`createNodeDeployTarget`) + its BAKE/SERVE seams
 * (`bakeNitroBundle`, `startLocalNitroServer`) are imported VENDOR-LIGHT by relative SOURCE path —
 * exactly the pattern E-F2 uses for the bake. `target.ts`/`bake.ts`/`serve.ts` and their whole sibling
 * subtree depend only on node built-ins (the heavy `nitropack` is a LAZY `await import` inside
 * `bake.ts`, resolved from deploy-node's own node_modules — it never resolves from this app's tree).
 * The package barrel `@ever-zero/deploy-node` re-exports `@ever-zero/plugin` (definePlugin/tokens) which would
 * drag vendors not in this app's dependency tree, so we sidestep it and import the leaf modules.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// --- The deploy-node TARGET + its BAKE/SERVE seams (vendor-light deploy-node SOURCE; see import note) ---
import { createNodeDeployTarget } from "../../../packages/plugins/deploy-node/src/target.js";
import { bakeNitroBundle } from "../../../packages/plugins/deploy-node/src/bake.js";
import { startLocalNitroServer } from "../../../packages/plugins/deploy-node/src/serve.js";
import type {
  BuildArtifact,
  DeployContext,
  TrafficSummary,
} from "../../../packages/plugins/deploy-node/src/deploy-target.js";

/** A real Rollup bake + a process spawn; give the joined lifecycle generous headroom (CI cold cache). */
const LIFECYCLE_TIMEOUT_MS = 180_000;

/** Distinct markers per route so a served-bytes assertion is unambiguous after the bake+boot. */
const HOME_MARKER = "E-F9-DEPLOY-NODE-HOME-MARKER";
const DOCS_MARKER = "E-F9-DEPLOY-NODE-DOCS-MARKER";

/** The committed Tier-0 heads (the prebaked static heads that travel onto the target — FR-010). */
const HOME_HTML = `<!doctype html><title>home</title><h1>${HOME_MARKER}</h1>`;
const DOCS_HTML = `<!doctype html><title>docs</title><h1>${DOCS_MARKER}</h1>`;

/**
 * A committed `BuildArtifact` — the deployable snapshot a real `0 build` hands the deploy step.
 * `builtFromRepoOnly: true` is the load-bearing invariant the target asserts (FR-013): the snapshot
 * is reproducible from committed data + traffic alone, never a production DB. The two Tier-0 heads
 * seed the bake's static scaffold; the inbound `runtimeBundleRef` is an unbaked placeholder that the
 * bake-on-deploy step REPLACES with the real on-disk bundle it produces.
 */
function committedArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [
      { route: "/", html: HOME_HTML },
      { route: "/docs", html: DOCS_HTML },
    ],
    runtimeBundleRef: "nitro://unbaked/placeholder.mjs",
    dataVersion: "data@ef9",
    trafficVersion: "traffic@ef9",
    builtFromRepoOnly: true,
    ...overrides,
  };
}

/** The in-repo committed demand summary the target reads (read-only; never a DB — §8.1, FR-010). */
const traffic: TrafficSummary = {
  version: "traffic@ef9",
  routes: [{ route: "/", demand: 10, recency: 1, tierHits: 5, genCost: 2 }],
  source: "in-repo-log",
};

/**
 * The resolved `DeployContext` the kernel hands the target (the SAME shape `0 deploy` builds). The
 * secrets resolver is by-name only (FR-014); the node target declares no secrets so it is never asked
 * for a literal value. `source: "cli"` selects the `0 deploy` surface — `/deploy` shares this path.
 */
function deployContext(overrides: Partial<DeployContext> = {}): DeployContext {
  return {
    artifact: committedArtifact(),
    env: "production",
    preset: "node-server",
    cache: { driver: "fs" },
    secrets: { resolve: async (name) => `value-of-${name}` },
    grants: { filesystem: [".output"] },
    traffic,
    source: "cli",
    ...overrides,
  };
}

/** Poll a URL until it answers (bounded), returning the first successful response status + body. */
async function fetchWhenUp(
  url: string,
  attempts = 80,
  everyMs = 100,
): Promise<{ status: number; body: string }> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      return { status: res.status, body: await res.text() };
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, everyMs));
    }
  }
  throw new Error(`server never came up at ${url}: ${(lastErr as Error)?.message ?? "unknown"}`);
}

/** True iff `p` is an existing, non-empty regular file on disk (a real artifact, not a dangling ref). */
async function isNonEmptyFile(p: string): Promise<boolean> {
  try {
    const s = await fs.stat(p);
    return s.isFile() && s.size > 0;
  } catch {
    return false;
  }
}

describe("E-F9 · deploy-node TARGET lifecycle (real Nitro bake → booted target → served bytes)", () => {
  let base: string;
  /** Any target whose ship() started a local server, torn down in afterEach so no child leaks. */
  const started: Array<{ stop: () => Promise<void> }> = [];

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef9-"));
  });
  afterEach(async () => {
    for (const t of started.splice(0)) {
      try {
        await t.stop();
      } catch {
        /* already stopped */
      }
    }
    await fs.rm(base, { recursive: true, force: true });
  });

  it(
    "deploy({ bake, start }) BAKES a runnable bundle, BOOTS it, and SERVES the committed head (404s unknown)",
    async () => {
      const cwd = path.join(base, "deploy");
      await fs.mkdir(cwd, { recursive: true });

      // The deploy-node TARGET the kernel binds behind DeployTargetRef (§32), configured to:
      //  - bake-on-deploy (gap #4): actually BUILD the Nitro node-server bundle on disk; and
      //  - local-start (gap #6): SPAWN that baked bundle and serve it on a real loopback port.
      // `serveUrl` is a deliberately-wrong constant so the assertion proves the REAL bound URL differs.
      const target = createNodeDeployTarget({
        cwd,
        outputDir: ".output",
        serveUrl: "http://localhost:9999",
        bake: { scaffoldDir: path.join(base, "bake-scaffold"), logLevel: 0 },
        start: { host: "127.0.0.1", readyTimeoutMs: 90_000 },
      });
      started.push(target);

      // 1+2+3 · The ONE call `0 deploy` makes: resolve → BAKE (real Rollup) → PACKAGE → BOOT (spawn).
      const result = await target.deploy(deployContext());

      // The lifecycle resolved to the REAL bound address of the running process — NOT the constant.
      expect(result.target).toBe("node");
      expect(result.tierMapping.pipeline).toBe("long-running-process");
      expect(result.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(result.url).not.toBe("http://localhost:9999");

      // A real, live handle is exposed by the target (gap #6): a child process with a pid, the same
      // bound url, and an exit code that is still null (it is actually running and serving).
      const handle = target.runningServer;
      expect(handle).toBeDefined();
      expect(handle?.url).toBe(result.url);
      expect(handle?.pid).toBeGreaterThan(0);
      expect(handle?.process.exitCode).toBeNull();

      // 2 · The BAKED + PACKAGED artifact EXISTS on disk — files present, not just a description:
      const outputRoot = path.join(cwd, ".output");
      const serverEntry = path.join(outputRoot, "server", "index.mjs");
      // (a) the spawnable web-standard server bundle is a real, non-empty Nitro build output.
      expect(await isNonEmptyFile(serverEntry)).toBe(true);
      // (b) BOTH committed Tier-0 heads were carried into the static public dir, byte-for-byte (FR-010).
      const stagedHome = await fs.readFile(path.join(outputRoot, "public", "index.html"), "utf8");
      expect(stagedHome).toBe(HOME_HTML);
      const stagedDocs = await fs.readFile(
        path.join(outputRoot, "public", "docs", "index.html"),
        "utf8",
      );
      expect(stagedDocs).toBe(DOCS_HTML);
      // (c) the committed-only deploy manifest reflects the snapshot (no DB read — FR-013).
      const manifest = JSON.parse(
        await fs.readFile(path.join(outputRoot, "ever-deploy.json"), "utf8"),
      ) as Record<string, unknown>;
      expect(manifest.target).toBe("node");
      expect(manifest.preset).toBe("node-server");
      expect(manifest.builtFromRepoOnly).toBe(true);
      expect(manifest.tier0RouteCount).toBe(2);

      // 4 · FETCH — the booted target SERVES real bytes. A known route returns a real 200 whose body
      // is the EXACT committed Tier-0 head served verbatim from the baked static dir (FR-010, §15.3 d).
      const home = await fetchWhenUp(`${result.url}/`);
      expect(home.status).toBe(200);
      expect(home.body).toBe(HOME_HTML);
      expect(home.body).toContain(HOME_MARKER);

      // The second committed head is served at its own crawlable URL ("/docs" → docs/index.html).
      const docs = await fetch(`${result.url}/docs`);
      expect(docs.status).toBe(200);
      expect(await docs.text()).toBe(DOCS_HTML);

      // An UNKNOWN route behaves correctly: a real 404 from the booted node-server (no static head,
      // no route handler) — the artifact is genuinely runnable + correct, not a stub that 200s all.
      const unknown = await fetch(`${result.url}/this-route-does-not-exist`);
      expect(unknown.status).toBe(404);

      // Tear the long-running process down deterministically; the handle clears (idempotent).
      await target.stop();
      expect(target.runningServer).toBeUndefined();
      expect(handle?.process.killed || handle?.process.exitCode !== null).toBe(true);
    },
    LIFECYCLE_TIMEOUT_MS,
  );

  it(
    "the BAKE seam + the SERVE seam compose: bakeNitroBundle writes files; startLocalNitroServer boots them",
    async () => {
      // Drive the two TARGET seams directly (the building blocks `deploy()` orchestrates), so the
      // baked-files-on-disk + booted-and-serving assertions hold independent of the deploy() wiring.
      const outputDir = path.join(base, "seam-output");

      // BAKE seam — the REAL Nitro pipeline `bakeViaDeployNode` calls: produce a deployable bundle.
      const baked = await bakeNitroBundle(committedArtifact(), {
        preset: "node-server",
        outputDir,
        scaffoldDir: path.join(base, "seam-scaffold"),
        logLevel: 0,
      });

      // The produced ref points at a REAL file on disk; the bake reports its true size (NFR-008).
      expect(baked.runtimeBundleRef).toBe(path.join(outputDir, "server", "index.mjs"));
      expect(baked.nitroPreset).toBe("node-server");
      expect(await isNonEmptyFile(baked.runtimeBundleRef)).toBe(true);
      const onDiskSize = (await fs.stat(baked.runtimeBundleRef)).size;
      expect(baked.bytes).toBe(onDiskSize);
      expect(baked.bytes).toBeGreaterThan(0);
      // The committed heads were carried into the baked public dir verbatim (copyPublicAssets, FR-010).
      expect(await fs.readFile(path.join(baked.publicDir, "index.html"), "utf8")).toBe(HOME_HTML);
      expect(await fs.readFile(path.join(baked.publicDir, "docs", "index.html"), "utf8")).toBe(
        DOCS_HTML,
      );

      // SERVE seam — SPAWN the baked bundle as a real process and wait until it is actually listening.
      const server = await startLocalNitroServer(baked.runtimeBundleRef, {
        host: "127.0.0.1",
        readyTimeoutMs: 60_000,
      });
      started.push({ stop: () => server.close() });

      // It bound a REAL free port and reported the REAL url it serves on (NFR-006) — not a constant.
      expect(server.pid).toBeGreaterThan(0);
      expect(server.host).toBe("127.0.0.1");
      expect(server.port).toBeGreaterThan(0);
      expect(server.url).toBe(`http://127.0.0.1:${server.port}`);
      expect(server.process.exitCode).toBeNull();

      // FETCH — the booted baked bundle serves the committed head bytes; an unknown route 404s.
      const home = await fetchWhenUp(`${server.url}/`);
      expect(home.status).toBe(200);
      expect(home.body).toBe(HOME_HTML);
      const unknown = await fetch(`${server.url}/nope-not-here`);
      expect(unknown.status).toBe(404);

      // close() truly stops the process; the port is no longer served.
      await server.close();
      expect(server.process.killed || server.process.exitCode !== null).toBe(true);
      await expect(fetch(server.url)).rejects.toBeDefined();
    },
    LIFECYCLE_TIMEOUT_MS,
  );

  it("refuses to bake/deploy an artifact not built from the committed repo alone (FR-013, Principle 4)", async () => {
    // The deploy-node TARGET refuses any snapshot that could have touched a production DB — the
    // creds-free / no-prod-DB invariant is enforced at the seam, loudly, before any work (NFR-008).
    const cwd = path.join(base, "guard");
    await fs.mkdir(cwd, { recursive: true });
    const target = createNodeDeployTarget({ cwd, outputDir: ".output", bake: { logLevel: 0 } });
    const tainted = committedArtifact({ builtFromRepoOnly: false as unknown as true });
    await expect(target.deploy(deployContext({ artifact: tainted }))).rejects.toThrow(
      /MUST NOT reach a production DB|repo alone/i,
    );
    // The bake seam guards the same invariant directly (E-F2 relies on this too).
    await expect(
      bakeNitroBundle(tainted, { outputDir: path.join(base, "guard-out") }),
    ).rejects.toThrow(/MUST NOT reach a production DB|repo alone/i);
  });
});
