/**
 * @ever-zero/deploy-node — REAL Nitro BAKE tests (re-audit gap #4).
 *
 * These assert the bake is GENUINE: it imports + invokes `nitropack` to BUILD a deployable
 * server bundle on disk and returns a real `runtimeBundleRef` that points at an existing,
 * non-empty file. No creds, no network, no DB — building is purely local (§15.3 d, FR-006/013).
 *
 * The Nitro build runs a real Rollup pass, so these tests carry a generous per-test timeout.
 */

import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { bakeNitroBundle } from "./bake.js";
import { startLocalNitroServer } from "./serve.js";
import type { BuildArtifact, DeployContext, TrafficSummary } from "./deploy-target.js";
import { createNodeDeployTarget } from "./target.js";

// A real bake runs Rollup; give each baking test plenty of headroom (CI cold-cache safe).
const BAKE_TIMEOUT_MS = 120_000;

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [
      { route: "/", html: "<!doctype html><title>home</title>" },
      { route: "/docs", html: "<!doctype html><title>docs</title>" },
    ],
    // A placeholder ref on the INBOUND artifact — the whole point of the bake is to REPLACE this
    // with a real, on-disk bundle ref produced by Nitro.
    runtimeBundleRef: "nitro://unbaked/placeholder.mjs",
    dataVersion: "data@v1",
    trafficVersion: "traffic@v1",
    builtFromRepoOnly: true,
    ...overrides,
  };
}

const traffic: TrafficSummary = {
  version: "traffic@v1",
  routes: [{ route: "/", demand: 10, recency: 1, tierHits: 5, genCost: 2 }],
  source: "in-repo-log",
};

function fakeContext(overrides: Partial<DeployContext> = {}): DeployContext {
  return {
    artifact: fakeArtifact(),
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

describe("bakeNitroBundle — REAL Nitro build produces a deployable bundle on disk (gap #4)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-bake-test-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it(
    "serves the baked responses before static HTML and keeps Accept variants separate",
    async () => {
      const json = '{"name":"Café"}';
      const text = "# Café\n\nRead `books` at noon.";
      const artifact = fakeArtifact({
        surfaces: {
          "/api/pages?id=docs": { body: json, contentType: "application/json" },
          "/llms-full.txt": { body: text, contentType: "text/plain; charset=utf-8", ignoreSearch: true },
          "/api/pages": { body: "[]", contentType: "application/json" },
          "/mcp": { body: "{}", contentType: "application/json" },
        },
        routeAudiences: { "/docs": { json: "/api/pages?id=docs", markdown: "/llms-full.txt" } },
      });
      const baked = await bakeNitroBundle(artifact, { outputDir: join(dir, "site") });
      const server = await startLocalNitroServer(baked.runtimeBundleRef);
      try {
        const get = (path: string, accept = "*/*", method = "GET") =>
          fetch(new URL(path, server.url), { method, headers: { accept } });
        const response = await get("/docs", "application/json");
        expect(response.headers.get("content-type")).toContain("application/json");
        expect(response.headers.get("vary")).toMatch(/accept/i);
        expect(await response.text()).toBe(json);
        expect(await (await get("/api/pages?id=docs")).text()).toBe(json);
        expect((await get("/api/pages?id=missing")).status).toBe(404);
        expect(await (await get("/docs?a=1", "application/json; charset=utf-8")).text()).toBe(json);
        expect(await (await get("/docs", "application/json;q=0")).text()).toBe(artifact.tier0Routes[1]!.html);
        expect(await (await get("/docs", "text/markdown")).text()).toBe(text);
        expect(await (await get("/docs", "text/x-markdown")).text()).toBe(text);
        expect(await (await get("/llms-full.txt")).text()).toBe(text);
        expect(await (await get("/llms-full.txt?source=guide")).text()).toBe(text);
        expect(await (await get("/api/pages")).text()).toBe("[]");
        expect(await (await get("/mcp")).text()).toBe("{}");
        const browser = await get("/docs", "text/html,application/json");
        expect(browser.headers.get("vary")).toMatch(/accept/i);
        expect(await browser.text()).toBe(artifact.tier0Routes[1]!.html);
        const head = await get("/docs", "application/json", "HEAD");
        expect(head.status).toBe(200);
        expect(await head.text()).toBe("");
        expect(head.headers.get("content-type")).toContain("application/json");
        expect((await get("/docs", "application/json", "POST")).status).not.toBe(200);
        expect((await get("/missing", "application/json")).status).toBe(404);
      } finally {
        await server.close();
      }
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "does not serve an earlier response when reusing the scaffold for an HTML-only build",
    async () => {
      const scaffoldDir = join(dir, "reused");
      const artifact = fakeArtifact({
        surfaces: { "/llms.txt": { contentType: "text/plain", body: "first build" } },
      });
      await bakeNitroBundle(artifact, { scaffoldDir, outputDir: join(dir, "first") });
      const second = await bakeNitroBundle(fakeArtifact(), { scaffoldDir, outputDir: join(dir, "second") });
      const server = await startLocalNitroServer(second.runtimeBundleRef);
      try {
        expect((await fetch(new URL("/llms.txt", server.url))).status).toBe(404);
      } finally {
        await server.close();
      }
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "invokes nitropack to write a non-empty server/index.mjs and returns a real runtimeBundleRef",
    async () => {
      const outputDir = join(dir, ".output");
      const baked = await bakeNitroBundle(fakeArtifact(), {
        preset: "node-server",
        outputDir,
        scaffoldDir: join(dir, "src-scaffold"),
        logLevel: 0,
      });

      // The returned ref is the produced server entry — it points at a REAL file on disk.
      expect(baked.runtimeBundleRef).toBe(join(outputDir, "server", "index.mjs"));
      expect(baked.serverDir).toBe(join(outputDir, "server"));
      expect(baked.publicDir).toBe(join(outputDir, "public"));
      expect(baked.nitroPreset).toBe("node-server");

      // REAL ARTIFACT: the bundle exists on disk and is non-empty (a genuine Nitro build output).
      const s = await stat(baked.runtimeBundleRef);
      expect(s.isFile()).toBe(true);
      expect(s.size).toBeGreaterThan(0);
      expect(baked.bytes).toBe(s.size);

      // The bundle is a web-standard server entry (a real module body, not an empty stub).
      const body = await readFile(baked.runtimeBundleRef, "utf8");
      expect(body.length).toBeGreaterThan(0);

      // The committed Tier-0 head was carried into the baked public dir verbatim (FR-010).
      const home = await readFile(join(baked.publicDir, "index.html"), "utf8");
      expect(home).toBe("<!doctype html><title>home</title>");
      const docs = await readFile(join(baked.publicDir, "docs", "index.html"), "utf8");
      expect(docs).toBe("<!doctype html><title>docs</title>");
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "the target's bake() method bakes into the target output dir and yields a real bundle",
    async () => {
      const target = createNodeDeployTarget({ cwd: dir, outputDir: ".output" });
      const baked = await target.bake(fakeArtifact(), "node-server", {
        scaffoldDir: join(dir, "tgt-scaffold"),
        logLevel: 0,
      });
      expect(baked.runtimeBundleRef).toBe(join(dir, ".output", "server", "index.mjs"));
      const s = await stat(baked.runtimeBundleRef);
      expect(s.size).toBeGreaterThan(0);
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "deploy({ bake: true }) builds the bundle and packages against the REAL produced ref",
    async () => {
      const target = createNodeDeployTarget({
        cwd: dir,
        outputDir: ".output",
        serveUrl: "https://app.example.com",
        bake: { scaffoldDir: join(dir, "deploy-scaffold"), logLevel: 0 },
      });

      const result = await target.deploy(fakeContext());
      expect(result.url).toBe("https://app.example.com");
      expect(result.target).toBe("node");

      // The deploy actually baked a real server bundle on disk.
      const entryPath = join(dir, ".output", "server", "index.mjs");
      const s = await stat(entryPath);
      expect(s.size).toBeGreaterThan(0);

      // The staged manifest reflects the committed-only provenance from the real deploy.
      const manifest = JSON.parse(
        await readFile(join(dir, ".output", "ever-deploy.json"), "utf8"),
      ) as Record<string, unknown>;
      expect(manifest.target).toBe("node");
      expect(manifest.builtFromRepoOnly).toBe(true);
      expect(manifest.tier0RouteCount).toBe(2);

      // The committed Tier-0 head is served from the baked static public dir.
      const home = await readFile(join(dir, ".output", "public", "index.html"), "utf8");
      expect(home).toBe("<!doctype html><title>home</title>");
    },
    BAKE_TIMEOUT_MS,
  );

  it("refuses to bake an artifact not built from the committed repo alone (FR-013)", async () => {
    await expect(
      bakeNitroBundle(fakeArtifact({ builtFromRepoOnly: false as unknown as true }), {
        outputDir: join(dir, ".output"),
      }),
    ).rejects.toThrow(/MUST NOT reach a production DB|repo alone/i);
  });
});
