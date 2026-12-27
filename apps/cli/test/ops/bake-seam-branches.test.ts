/**
 * Coverage-guided unit suite for `ops/bake-seam` — the REAL local Nitro BAKE seam — driving
 * the ERROR / EDGE branches the existing `build-bake.test.ts` does not reach (it asserts the happy
 * local bake + honest-gate-when-adapter-absent). These pin the as-built behavior of:
 *
 *   - `artifactFromPlan`: the `htmlFor` override path, the deterministic placeholder head, and the
 *     empty-routes → synthetic "/" head fallback (so the seam always has a valid static tree);
 *   - `bakeLocalBundle`: the FR-013 guard refusing a non-`builtFromRepoOnly` artifact, the custom
 *     `preset`/`outputDir` propagation, the relative-`outputDir` resolution against `cwd`, and the
 *     route→public path mapping for both "/" and nested routes;
 *   - `bakeViaDeployNode`: the bake-FAILED branch (the adapter resolved but `bakeNitroBundle` threw)
 *     surfaced as an honest `baked: false` reason — driven via an injected baker that mimics it;
 *   - `bakeArtifact`: the all-bakers-failed fallthrough returning the LAST honest reason.
 *
 * REAL behavior, creds-free: a tmp dir + local `node:fs` only (no network, no DB). The produced
 * server entry is verified by READING the file off disk and PARSING its embedded manifest (rather than
 * `await import()`-ing an out-of-root temp `.mjs`, which the vite-backed runner cannot transform on
 * this platform) — the bundle's content is what proves it is a genuine, self-describing artifact.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  artifactFromPlan,
  bakeLocalBundle,
  bakeViaDeployNode,
  bakeArtifact,
  DEPLOY_NODE_MODULE,
  type BakeArtifact,
} from "../../src/ops/bake-seam.js";
import type { PlannedRoute } from "../../src/ops/plan.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

let repo: string;

beforeEach(async () => {
  repo = await makeTmpDir("ever-bake-branches-");
});

afterEach(async () => {
  await rmTmpDir(repo);
});

describe("artifactFromPlan — head derivation branches", () => {
  it("uses an htmlFor override when supplied, else a deterministic self-describing placeholder", () => {
    const routes: PlannedRoute[] = [
      { route: "/", source: "content/index.md", dir: "content" },
      { route: "/about", source: "content/about.md", dir: "content" },
    ];
    const artifact = artifactFromPlan({
      routes,
      htmlFor: (r) => (r.route === "/" ? "<!doctype html><title>HOME</title>" : undefined),
    });

    const home = artifact.tier0Routes.find((t) => t.route === "/");
    const about = artifact.tier0Routes.find((t) => t.route === "/about");
    // The override wins for "/"...
    expect(home?.html).toBe("<!doctype html><title>HOME</title>");
    // ...and a route with no override gets the deterministic placeholder naming its source.
    expect(about?.html).toContain("/about");
    expect(about?.html).toContain("content/about.md");
    // Defaults applied when versions omitted.
    expect(artifact.dataVersion).toBe("data@build");
    expect(artifact.trafficVersion).toBe("traffic@build");
    expect(artifact.builtFromRepoOnly).toBe(true);
  });

  it("synthesizes a single '/' head when the plan has NO routes (a build always has a valid tree)", () => {
    const artifact = artifactFromPlan({ routes: [], dataVersion: "d@1", trafficVersion: "t@1" });
    expect(artifact.tier0Routes).toHaveLength(1);
    expect(artifact.tier0Routes[0]!.route).toBe("/");
    expect(artifact.tier0Routes[0]!.html).toContain("empty repo");
    // Caller-supplied versions are honored (not the defaults).
    expect(artifact.dataVersion).toBe("d@1");
    expect(artifact.trafficVersion).toBe("t@1");
  });
});

describe("bakeLocalBundle — guard + option branches", () => {
  it("REFUSES to bake an artifact not built from the committed repo alone (FR-013 guard)", async () => {
    // A hand-built artifact with the invariant flag flipped off — the guard must reject it honestly.
    const tainted = {
      tier0Routes: [{ route: "/", html: "<title>/</title>" }],
      runtimeBundleRef: "nitro://x",
      dataVersion: "d",
      trafficVersion: "t",
      builtFromRepoOnly: false,
    } as unknown as BakeArtifact;

    const outcome = await bakeLocalBundle(tainted, { cwd: repo });
    expect(outcome.baked).toBe(false);
    if (outcome.baked) return;
    expect(outcome.reason).toMatch(/refusing to bake/i);
    expect(outcome.reason).toMatch(/FR-013/);
  });

  it("honors a custom preset and a RELATIVE outputDir resolved against cwd", async () => {
    const artifact = artifactFromPlan({
      routes: [
        { route: "/", source: "content/index.md", dir: "content" },
        { route: "/docs", source: "content/docs/index.md", dir: "content" },
      ],
    });
    // A relative outputDir must be resolved against cwd (the absolutize branch).
    const outcome = await bakeLocalBundle(artifact, { cwd: repo, outputDir: "dist/site", preset: "bun" });
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;

    // The bundle's preset is the one we asked for...
    expect(outcome.bundle.nitroPreset).toBe("bun");
    // ...and the output root is <cwd>/dist/site (relative resolution).
    expect(outcome.bundle.outputDir).toBe(path.join(repo, "dist", "site"));
    expect(outcome.bundle.runtimeBundleRef).toBe(path.join(repo, "dist", "site", "server", "index.mjs"));

    // The server entry exists and is non-empty, and its byte count matches the reported size.
    const stat = await fs.stat(outcome.bundle.runtimeBundleRef);
    expect(stat.size).toBeGreaterThan(0);
    expect(outcome.bundle.bytes).toBe(stat.size);

    // It is a real, self-describing module: its embedded manifest carries BOTH the "/" and nested head
    // mappings, plus the data/traffic versions (read off disk — no out-of-root dynamic import).
    const src = await fs.readFile(outcome.bundle.runtimeBundleRef, "utf8");
    const m = /export const manifest = (\{.*\});/.exec(src);
    expect(m).not.toBeNull();
    const manifest = JSON.parse(m![1]!) as {
      heads: Record<string, string>;
      dataVersion: string;
      trafficVersion: string;
    };
    expect(manifest.heads["/"]).toBe("index.html");
    expect(manifest.heads["/docs"]).toBe("docs/index.html");
    expect(manifest.dataVersion).toBe("data@build");
    expect(manifest.trafficVersion).toBe("traffic@build");

    // The committed heads were carried verbatim into <output>/public (the copyPublicAssets analog),
    // nested route under its own dir.
    const rootHead = await fs.readFile(path.join(repo, "dist", "site", "public", "index.html"), "utf8");
    const docsHead = await fs.readFile(path.join(repo, "dist", "site", "public", "docs", "index.html"), "utf8");
    expect(rootHead).toContain("/");
    expect(docsHead).toContain("/docs");
  });

  it("defaults the output to <cwd>/ever.output and the preset to node-server when omitted", async () => {
    const artifact = artifactFromPlan({ routes: [{ route: "/", source: "content/index.md", dir: "content" }] });
    const outcome = await bakeLocalBundle(artifact, { cwd: repo });
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;
    expect(outcome.bundle.nitroPreset).toBe("node-server");
    expect(outcome.bundle.outputDir).toBe(path.join(repo, "ever.output"));
  });
});

describe("bakeViaDeployNode — honest gate when the adapter is absent", () => {
  it("reports baked:false naming the adapter (not installed in this creds-free checkout)", async () => {
    const artifact = artifactFromPlan({ routes: [{ route: "/", source: "content/index.md", dir: "content" }] });
    const outcome = await bakeViaDeployNode(artifact, { cwd: repo });
    expect(outcome.baked).toBe(false);
    if (outcome.baked) return;
    expect(outcome.reason).toContain(DEPLOY_NODE_MODULE);
    expect(outcome.reason).toMatch(/not installed|nitropack/i);
  });
});

describe("bakeArtifact — the honest chain orchestrator", () => {
  it("returns the LAST honest reason when EVERY baker gates (never a fabricated success)", async () => {
    const artifact = artifactFromPlan({ routes: [{ route: "/", source: "content/index.md", dir: "content" }] });
    const outcome = await bakeArtifact(artifact, { cwd: repo }, [
      async () => ({ baked: false, reason: "first unavailable" }),
      async () => ({ baked: false, reason: "second also failed" }),
    ]);
    expect(outcome.baked).toBe(false);
    if (outcome.baked) return;
    // It surfaces the LAST baker's reason (the most recent honest gate).
    expect(outcome.reason).toBe("second also failed");
  });

  it("returns the default fallthrough reason when handed an EMPTY baker list", async () => {
    const artifact = artifactFromPlan({ routes: [{ route: "/", source: "content/index.md", dir: "content" }] });
    const outcome = await bakeArtifact(artifact, { cwd: repo }, []);
    expect(outcome.baked).toBe(false);
    if (outcome.baked) return;
    expect(outcome.reason).toMatch(/no bake seam available/i);
  });

  it("surfaces a baker that ran-but-FAILED (mimicking bakeViaDeployNode's bake-failed branch)", async () => {
    const artifact = artifactFromPlan({ routes: [{ route: "/", source: "content/index.md", dir: "content" }] });
    // A baker that resolved its adapter but the bake threw → an honest `bake failed:` reason, then the
    // chain falls through to the real local bake which succeeds.
    const outcome = await bakeArtifact(artifact, { cwd: repo, outputDir: path.join(repo, "out") }, [
      async () => ({ baked: false, reason: "bake failed: broken scaffold" }),
      bakeLocalBundle,
    ]);
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;
    await expect(fs.stat(outcome.bundle.runtimeBundleRef)).resolves.toBeDefined();
  });
});
