/**
 * `0 build` live BAKE seam (re-audit gap #3, §15.3 d, FR-006): the build no longer stops at the plan
 * with a hard-coded `baked: false` — it invokes the REAL bake seam to produce a deployable bundle ON
 * DISK and reports `baked: true` with the produced artifact.
 *
 * These assert REAL behavior, creds-free (a tmp repo, local fs only, no network, no DB):
 *   - the local bake writes a genuine, non-empty, LOADABLE web-standard server entry to disk;
 *   - `runBuild` reports `baked: true` with a `runtimeBundleRef` that EXISTS on disk (a real artifact);
 *   - `bakeViaDeployNode` gates HONESTLY (`baked: false` + a clear reason) when `@ever-zero/deploy-node`
 *     (the Nitro toolchain) is not installed in this checkout — never a fabricated bundle;
 *   - the default bake chain falls back from the (absent) Nitro adapter to the local bake, so the
 *     build still produces a real bundle creds-free;
 *   - `--no-bake` emits the deterministic plan only (`baked: false`, skip reason).
 */

import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import * as path from "node:path";
import { runBuild } from "../../src/ops/build-op.js";
import {
  bakeLocalBundle,
  bakeViaDeployNode,
  bakeArtifact,
  artifactFromPlan,
  DEPLOY_NODE_MODULE,
} from "../../src/ops/bake-seam.js";
import { makeTmpDirIn, rmTmpDir } from "../fakes.js";

// This suite bakes a real server `.mjs` to disk and then dynamic-`import()`s it. Under Vitest with
// coverage that import goes through Vite, whose `server.fs.allow` is scoped to the project root — a
// repo under `os.tmpdir()` is OUTSIDE that allowlist and fails to load. Root the tmp repo inside this
// package (under the test file's own directory) so the baked module stays within `fs.allow` and the
// suite passes under per-package vitest AND `--coverage`. (See `makeTmpDirIn` for the full rationale.)
const TMP_BASE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".tmp-build-bake");

let repo: string;

beforeEach(async () => {
  repo = await makeTmpDirIn(TMP_BASE, "ever-build-bake-");
  // A real data repo with two content routes the build plan discovers + the bake carries as heads.
  await fs.mkdir(path.join(repo, "content", "docs"), { recursive: true });
  await fs.writeFile(path.join(repo, "content", "index.md"), "# home", "utf8");
  await fs.writeFile(path.join(repo, "content", "docs", "index.md"), "# docs", "utf8");
});

afterEach(async () => {
  await rmTmpDir(repo);
});

// Remove the (now-empty) per-suite TMP_BASE parent so a run leaves the tree exactly as it found it.
afterAll(async () => {
  await rmTmpDir(TMP_BASE);
});

describe("authored Markdown in a local build", () => {
  async function bake(dir: string) {
    const result = await runBuild(dir, "development", { localBake: true });
    expect(result.baked).toBe(true);
    const read = (slug: string) =>
      fs.readFile(path.join(result.bundle!.outputDir, "public", slug, "index.html"), "utf8");
    return { result, read };
  }

  it("serves the first fact at its own path and at the preview home without inventing a planned route", async () => {
    const dir = path.join(repo, "starter");
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "hours.md"), "## fact\r\n\r\nThe reading room opens at noon.");
    const { result, read } = await bake(dir);
    expect(result.routes.map((r) => r.route)).toEqual(["/hours"]);
    const html = await read("hours");
    expect(html).toContain("The reading room opens at noon.");
    expect(html).toContain('data-route="/hours"');
    expect(html).not.toContain("/__ever/reload");
    expect(await read("")).toBe(html);
    const { default: handler } = await import(pathToFileURL(result.bundle!.runtimeBundleRef).href);
    for (const accept of ["application/json", "text/markdown"]) {
      const request = (route: string): Promise<Response> =>
        handler.fetch(new Request("http://ever.local" + route, { headers: { accept } }));
      const home = await request("/");
      const article = await request("/hours");
      const body = await article.text();
      expect(body).toContain("The reading room opens at noon.");
      expect(home.headers.get("content-type")).toBe(article.headers.get("content-type"));
      expect(await home.text()).toBe(body);
    }
  });

  it("keeps an explicit home and escapes authored text without a model", async () => {
    await fs.writeFile(path.join(repo, "content", "index.md"), "# Café & tea\n\nOpen **daily**. <button>Visit</button>");
    const { read } = await bake(repo);
    const home = await read("");
    expect(home).toContain("<h1>Café &amp; tea</h1>");
    expect(home).toContain("<strong>daily</strong>");
    expect(home).toContain("&lt;button&gt;Visit&lt;/button&gt;");
    expect(home).not.toContain("<button>");
    expect(home).not.toContain("/__ever/reload");
  });

  it("uses the first planned page for a missing home even with a second route", async () => {
    const dir = path.join(repo, "multiple");
    await fs.mkdir(path.join(dir, "pages"), { recursive: true });
    await fs.writeFile(path.join(dir, "pages", "visit.md"), "# Visit");
    await fs.writeFile(path.join(dir, "pages", "about.md"), "# About");
    const { read, result } = await bake(dir);
    expect(result.routeCount).toBe(2);
    expect(await read("")).toBe(await read("about"));
    expect(await read("visit")).toContain("<h1>Visit</h1>");
  });

  it("preserves nested index pages", async () => {
    const { read } = await bake(repo);
    expect(await read("docs")).toContain("<h1>docs</h1>");
  });

  it("does not turn structured records or metadata into page text", async () => {
    await fs.writeFile(path.join(repo, "content", "record.json"), '{"note":"record value"}');
    await fs.writeFile(path.join(repo, "content", "memo.md"), "---\nnote: private note\n---\n\n# Memo");
    const { read } = await bake(repo);
    expect(await read("record")).not.toContain("record value");
    expect(await read("memo")).not.toContain("private note");
  });
});

describe("0 build — local bake produces a real deployable bundle on disk (gap #3)", () => {
  it("bakeLocalBundle writes a genuine, non-empty, LOADABLE server entry to disk", async () => {
    const artifact = artifactFromPlan({
      routes: [
        { route: "/", source: "content/index.md" },
        { route: "/docs", source: "content/docs/index.md" },
      ],
    });
    const outputDir = path.join(repo, "ever.output");
    const outcome = await bakeLocalBundle(artifact, { cwd: repo, outputDir });
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;

    // The produced server entry actually EXISTS on disk and is non-empty (a real artifact).
    const s = await fs.stat(outcome.bundle.runtimeBundleRef);
    expect(s.size).toBeGreaterThan(0);
    expect(outcome.bundle.bytes).toBe(s.size);

    // It is a real, loadable ESM module exporting a web-standard fetch handler over the Tier-0 heads.
    const mod = await import(pathToFileURL(outcome.bundle.runtimeBundleRef).href);
    expect(typeof mod.default.fetch).toBe("function");
    const res = await mod.default.fetch(new Request("http://x/docs"));
    expect(res.status).toBe(200);

    // The committed Tier-0 heads were carried into <output>/public verbatim (copyPublicAssets analog).
    const head = await fs.readFile(path.join(outputDir, "public", "docs", "index.html"), "utf8");
    expect(head).toContain("/docs");
  });

  it("runBuild reports baked: true with a runtimeBundleRef that EXISTS on disk", { timeout: 60_000 }, async () => {
    const outputDir = path.join(repo, "out");
    const result = await runBuild(repo, "production", { outputDir });
    expect(result.phase).toBe("build");
    expect(result.routeCount).toBe(2); // "/" and "/docs"
    // The build actually baked a bundle (not the old hard-coded `baked: false`).
    expect(result.baked).toBe(true);
    expect(result.bundle).toBeDefined();
    await expect(fs.stat(result.bundle!.runtimeBundleRef)).resolves.toBeDefined();
    expect(result.bundle!.bytes).toBeGreaterThan(0);
  });

  it("the default bake chain falls back from the absent Nitro adapter to the local bake", { timeout: 60_000 }, async () => {
    const result = await runBuild(repo, "preview", { outputDir: path.join(repo, "out2") });
    // @ever-zero/deploy-node is not resolvable from the `0` binary here, so the chain used the local bake —
    // and STILL produced a real, on-disk baked bundle creds-free.
    expect(result.baked).toBe(true);
    expect(result.bundle!.nitroPreset).toBe("node-server");
  });
});

describe("0 build — honest gating when the Nitro toolchain is absent", () => {
  it("bakeViaDeployNode reports baked: false with a clear reason (never a fabricated bundle)", async () => {
    const artifact = artifactFromPlan({ routes: [{ route: "/", source: "content/index.md" }] });
    const outcome = await bakeViaDeployNode(artifact, { cwd: repo });
    // The adapter is not installed in this creds-free checkout → an honest "unavailable" gate.
    expect(outcome.baked).toBe(false);
    if (outcome.baked) return;
    expect(outcome.reason).toContain(DEPLOY_NODE_MODULE);
    expect(outcome.reason).toMatch(/not installed|nitropack/i);
  });

  it("a build with --no-bake emits the plan only (baked: false, skip reason)", { timeout: 60_000 }, async () => {
    const result = await runBuild(repo, "production", { bake: false });
    expect(result.baked).toBe(false);
    expect(result.bakeReason).toMatch(/skip/i);
    // The deterministic plan is still present.
    expect(result.routeCount).toBe(2);
  });
});

describe("0 build — the bake seam is injectable (tests drive a real on-disk bake)", () => {
  it("runBuild uses an injected baker chain and surfaces its produced bundle", { timeout: 60_000 }, async () => {
    const outputDir = path.join(repo, "injected");
    // Inject the local bake directly as the only baker — proving the seam is the wiring point.
    const result = await runBuild(repo, "production", { outputDir, bakers: [bakeLocalBundle] });
    expect(result.baked).toBe(true);
    await expect(fs.stat(result.bundle!.runtimeBundleRef)).resolves.toBeDefined();
  });

  it("bakeArtifact returns the FIRST successful baker's bundle (honest chain)", async () => {
    const artifact = artifactFromPlan({ routes: [{ route: "/", source: "content/index.md" }] });
    // First baker gates honestly; the chain proceeds to the local bake which succeeds.
    const outcome = await bakeArtifact(artifact, { cwd: repo, outputDir: path.join(repo, "chain") }, [
      async () => ({ baked: false, reason: "first baker unavailable" }),
      bakeLocalBundle,
    ]);
    expect(outcome.baked).toBe(true);
  });

  it("runBuild with `localBake` forces the dependency-free standalone fetch bundle (skips the Nitro chain)", { timeout: 60_000 }, async () => {
    // `--local-bake` / EVER_BAKE_LOCAL=1 maps to `localBake: true`. It must produce the standalone
    // web-standard bundle that exports a real `default.fetch` handler + a self-describing manifest —
    // the creds-free deliverable — even though the default chain would prefer the Nitro bake when
    // `@ever-zero/deploy-node` is resolvable. We assert the produced bundle has that exact shape by reading
    // the generated source (string inspection, not a dynamic import — robust to the documented
    // space-in-repo-path Vite-import flake that the sibling LOADABLE test hits on this checkout).
    const outputDir = path.join(repo, "local-bake");
    const result = await runBuild(repo, "production", { outputDir, localBake: true });
    expect(result.baked).toBe(true);
    expect(result.bundle).toBeDefined();
    // The standalone local bake names the node-server preset and writes a server/index.mjs.
    expect(result.bundle!.nitroPreset).toBe("node-server");
    const src = await fs.readFile(result.bundle!.runtimeBundleRef, "utf8");
    // The local bake's distinguishing source markers (the Nitro bundle has none of these): the
    // `ever-zero-cli local bake` banner, a `default` object with a `fetch(request)` handler, the
    // `ever-node` runtime tag, the grounded "/" head, and the EXACT-match 404 (no home-head fallback).
    expect(src).toContain("Generated by ever-zero-cli local bake");
    expect(src).toContain("async fetch(request)");
    expect(src).toContain('runtime = "ever-node"');
    expect(src).toContain('"/":"index.html"');
    expect(src).toContain('status: 404');
  });
});
