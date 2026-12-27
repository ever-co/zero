/**
 * E-F12 · CROSS-TARGET IDENTICAL Tier-0 PROJECTION — one BuildArtifact, three targets, byte-identical
 * emitted heads (010-deploy-targets FR-009, A#5, NFR-002).
 *
 * Each deploy target carries the committed Tier-0 head, and each is individually tested to ship it
 * byte-for-byte (deploy-vercel `deploy.test`, deploy-node E-F9, deploy-cloudflare bake). What was
 * MISSING is the single-artifact → multi-target IDENTICAL-emission proof: that the SAME committed head
 * projects to the SAME bytes at the SAME route path on ALL THREE targets (the §N.2 "the prebake is a
 * pure projection of committed data" guarantee, NFR-002 determinism). This flow closes that.
 *
 * It builds ONE `BuildArtifact` with ≥2 Tier-0 heads and emits it through each target's REAL emit seam
 * (no live publish, no DB, no network egress — FR-013):
 *   - VERCEL  — `emitBuildOutput` writes `.vercel/output/static/<staticPathFor(route)>` (pure fs).
 *   - NODE    — `bakeNitroBundle` runs the real Nitro `node-server` pipeline; `copyPublicAssets`
 *               carries the heads into `<output>/public/<staticPathFor(route)>` (FR-010).
 *   - CLOUDFLARE — `bakeWorkerArtifact` runs the real Nitro `cloudflare-module` pipeline; the heads
 *               land in the Static Assets dir at `<staticPathFor(route)>`.
 * Then it asserts every target's emitted `index.html` (and a second route) is byte-identical to the
 * committed head AND to each other target's. Directly closes FR-009 / A#5 / NFR-002.
 *
 * Import note (vendor-light, like E-F9): the three emit seams are imported by relative SOURCE path so
 * this app's tree is not asked to resolve each plugin's package barrel (which re-exports @ever-zero/plugin
 * and would drag vendors not in this app's deps). The heavy `nitropack` is a LAZY `await import` inside
 * each bake, resolved from that plugin's own node_modules — never from this app's tree.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// --- VERCEL emit seam (pure fs Build Output writer — no Nitro) ---
import { emitBuildOutput, OUTPUT_DIR, staticPathFor as vercelStaticPathFor } from "../../../packages/plugins/deploy-vercel/src/build-output.js";
import { VERCEL_TIERS } from "../../../packages/plugins/deploy-vercel/src/tiers.js";
import type { BuildArtifact as VercelArtifact } from "../../../packages/plugins/deploy-vercel/src/contract.js";
// --- NODE emit seam (real Nitro node-server bake → public static dir) ---
import { bakeNitroBundle } from "../../../packages/plugins/deploy-node/src/bake.js";
import { staticPathFor as nodeStaticPathFor } from "../../../packages/plugins/deploy-node/src/target.js";
// --- CLOUDFLARE emit seam (real Nitro cloudflare-module bake → Static Assets dir) ---
import { bakeWorkerArtifact, staticPathFor as cfStaticPathFor } from "../../../packages/plugins/deploy-cloudflare/src/bake-worker.js";

/** Two real Nitro bakes (node + cloudflare) over a scaffold + the Vercel fs emit; allow CI headroom. */
const EMIT_TIMEOUT_MS = 240_000;

/** Distinct markers per route so a byte-identity assertion is unambiguous across the three targets. */
const HOME_MARKER = "E-F12-CROSS-TARGET-HOME";
const DOCS_MARKER = "E-F12-CROSS-TARGET-DOCS";

/** The committed Tier-0 heads — the SAME bytes every target must project identically (NFR-002). */
const HOME_HTML = `<!doctype html><meta charset="utf-8"><title>home</title><h1>${HOME_MARKER}</h1>`;
const DOCS_HTML = `<!doctype html><meta charset="utf-8"><title>docs</title><h1>${DOCS_MARKER}</h1>`;

/** ONE committed BuildArtifact with two Tier-0 heads — fed to all three targets unchanged. */
function committedArtifact(): VercelArtifact {
  return {
    tier0Routes: [
      { route: "/", html: HOME_HTML },
      { route: "/docs", html: DOCS_HTML },
    ],
    runtimeBundleRef: "nitro://unbaked/placeholder.mjs",
    dataVersion: "data@ef12",
    trafficVersion: "traffic@ef12",
    builtFromRepoOnly: true,
  };
}

async function readFileUtf8(p: string): Promise<string> {
  return fs.readFile(p, "utf8");
}

describe("E-F12 · cross-target identical Tier-0 projection (FR-009, A#5, NFR-002)", () => {
  let base: string;

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef12-"));
  });
  afterEach(async () => {
    await fs.rm(base, { recursive: true, force: true });
  });

  it("emits the SAME committed head byte-for-byte at the SAME path on vercel, node, and cloudflare", async () => {
    const artifact = committedArtifact();

    // All three targets use a route→static-path sanitiser that must agree ("/" → index.html,
    // "/docs" → docs/index.html). Assert the projection PATHS agree first (the §N.2 pure projection).
    for (const route of ["/", "/docs", "/sitemap.xml"]) {
      expect(nodeStaticPathFor(route)).toBe(vercelStaticPathFor(route));
      expect(cfStaticPathFor(route)).toBe(vercelStaticPathFor(route));
    }
    const homePath = vercelStaticPathFor("/"); // "index.html"
    const docsPath = vercelStaticPathFor("/docs"); // "docs/index.html"

    // (1) VERCEL — emit the real Build Output tree (pure fs). Heads land under static/<path>.
    const vercelCwd = path.join(base, "vercel");
    await fs.mkdir(vercelCwd, { recursive: true });
    await emitBuildOutput(artifact, VERCEL_TIERS, vercelCwd);
    const vercelStaticRoot = path.join(vercelCwd, OUTPUT_DIR, "static");
    const vercelHome = await readFileUtf8(path.join(vercelStaticRoot, homePath));
    const vercelDocs = await readFileUtf8(path.join(vercelStaticRoot, docsPath));

    // (2) NODE — real Nitro node-server bake; copyPublicAssets carries the heads into <output>/public.
    const nodeOut = path.join(base, "node-output");
    const nodeBaked = await bakeNitroBundle(artifact, {
      preset: "node-server",
      outputDir: nodeOut,
      scaffoldDir: path.join(base, "node-scaffold"),
      logLevel: 0,
    });
    const nodeHome = await readFileUtf8(path.join(nodeBaked.publicDir, homePath));
    const nodeDocs = await readFileUtf8(path.join(nodeBaked.publicDir, docsPath));

    // (3) CLOUDFLARE — real Nitro cloudflare-module bake; heads land in the Static Assets dir.
    const cfBaked = await bakeWorkerArtifact(artifact, {
      outputDir: path.join(base, "cf-output"),
      scaffoldDir: path.join(base, "cf-scaffold"),
      logLevel: 0,
    });
    const cfHome = await readFileUtf8(path.join(cfBaked.staticAssetsDir, homePath));
    const cfDocs = await readFileUtf8(path.join(cfBaked.staticAssetsDir, docsPath));

    // Every target's emitted head equals the COMMITTED head (a pure projection — FR-010, NFR-002).
    expect(vercelHome).toBe(HOME_HTML);
    expect(nodeHome).toBe(HOME_HTML);
    expect(cfHome).toBe(HOME_HTML);
    expect(vercelDocs).toBe(DOCS_HTML);
    expect(nodeDocs).toBe(DOCS_HTML);
    expect(cfDocs).toBe(DOCS_HTML);

    // And the three targets are byte-IDENTICAL to each other (the cross-target guarantee, FR-009/A#5).
    expect(new Set([vercelHome, nodeHome, cfHome]).size).toBe(1);
    expect(new Set([vercelDocs, nodeDocs, cfDocs]).size).toBe(1);

    // The markers survived verbatim on every target (no transform, no re-encoding — NFR-002).
    for (const head of [vercelHome, nodeHome, cfHome]) expect(head).toContain(HOME_MARKER);
    for (const head of [vercelDocs, nodeDocs, cfDocs]) expect(head).toContain(DOCS_MARKER);
  }, EMIT_TIMEOUT_MS);
});
