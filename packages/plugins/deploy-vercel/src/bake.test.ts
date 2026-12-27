/**
 * @ever-zero/deploy-vercel — REAL in-package Nitro BAKE tests (re-audit #6).
 *
 * These assert the bake is GENUINE: it imports + invokes `nitropack` with the `vercel` preset to
 * BUILD a deployable `.vercel/output/` Build Output API v3 tree on disk and returns a real
 * `runtimeBundleRef` that points at an existing, non-empty compiled handler bundle. No creds, no
 * network, no DB — building is purely local (§15.3 b, FR-004/006/013). The genuinely privileged half
 * (the UPLOAD of `.vercel/output/`) stays env-gated in `target.ts`, untouched here.
 *
 * The Nitro build runs a real Rollup pass, so these tests carry a generous per-test timeout.
 */

import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  bakeVercelBundle,
  NITRO_VERCEL_PRESET,
  VERCEL_FALLBACK_FUNCTION,
  VERCEL_FUNCTION_ENTRY,
} from "./bake.js";
import type { BuildArtifact } from "./contract.js";
import { VercelDeployTarget } from "./target.js";

// A real bake runs Rollup; give each baking test plenty of headroom (CI cold-cache safe).
const BAKE_TIMEOUT_MS = 180_000;

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [
      { route: "/", html: "<!doctype html><title>home</title>" },
      { route: "/docs", html: "<!doctype html><title>docs</title>" },
    ],
    // A placeholder ref on the INBOUND artifact — the whole point of the bake is to REPLACE this
    // with a real, on-disk bundle ref produced by the Nitro vercel preset.
    runtimeBundleRef: "nitro://unbaked/placeholder.mjs",
    dataVersion: "data@v1",
    trafficVersion: "traffic@v1",
    builtFromRepoOnly: true,
    ...overrides,
  };
}

describe("bakeVercelBundle — REAL Nitro vercel-preset build produces a Build Output tree (re-audit #6)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-vercel-bake-test-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it(
    "invokes nitropack to write a non-empty function handler and returns a real runtimeBundleRef",
    async () => {
      const outputDir = join(dir, ".vercel/output");
      const baked = await bakeVercelBundle(fakeArtifact(), {
        outputDir,
        scaffoldDir: join(dir, "src-scaffold"),
        logLevel: 0,
      });

      // The returned ref is the compiled handler bundle — it points at a REAL file on disk, at the
      // Nitro vercel preset's pinned function layout.
      const expectedEntry = join(outputDir, VERCEL_FALLBACK_FUNCTION, VERCEL_FUNCTION_ENTRY);
      expect(baked.runtimeBundleRef).toBe(expectedEntry);
      expect(baked.outputDir).toBe(outputDir);
      expect(baked.functionDir).toBe(join(outputDir, VERCEL_FALLBACK_FUNCTION));
      expect(baked.staticDir).toBe(join(outputDir, "static"));
      expect(baked.configPath).toBe(join(outputDir, "config.json"));
      expect(baked.nitroPreset).toBe(NITRO_VERCEL_PRESET);
      expect(baked.nitroPreset).toBe("vercel");

      // REAL ARTIFACT: the handler bundle exists on disk and is non-empty (a genuine Nitro build).
      const s = await stat(baked.runtimeBundleRef);
      expect(s.isFile()).toBe(true);
      expect(s.size).toBeGreaterThan(0);
      expect(baked.bytes).toBe(s.size);

      // The bundle is a real module body, not an empty stub.
      const body = await readFile(baked.runtimeBundleRef, "utf8");
      expect(body.length).toBeGreaterThan(0);

      // The Build Output API config.json (version 3) was written by the preset.
      const config = JSON.parse(await readFile(baked.configPath, "utf8")) as { version: number };
      expect(config.version).toBe(3);

      // The Fluid-Compute function's .vc-config.json is a real Nodejs launcher with streaming.
      const vc = JSON.parse(
        await readFile(join(baked.functionDir, ".vc-config.json"), "utf8"),
      ) as { handler: string; launcherType: string; supportsResponseStreaming: boolean };
      expect(vc.handler).toBe("index.mjs");
      expect(vc.launcherType).toBe("Nodejs");
      expect(vc.supportsResponseStreaming).toBe(true);

      // The committed Tier-0 heads were carried into the baked static dir verbatim (FR-010).
      const home = await readFile(join(baked.staticDir, "index.html"), "utf8");
      expect(home).toBe("<!doctype html><title>home</title>");
      const docs = await readFile(join(baked.staticDir, "docs", "index.html"), "utf8");
      expect(docs).toBe("<!doctype html><title>docs</title>");
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "the target's bake() method bakes into a real bundle the deploy upload can consume",
    async () => {
      const target = new VercelDeployTarget({ cwd: dir });
      const baked = await target.bake(fakeArtifact(), {
        outputDir: join(dir, "tgt-out/.vercel/output"),
        scaffoldDir: join(dir, "tgt-scaffold"),
        logLevel: 0,
      });
      expect(baked.runtimeBundleRef).toBe(
        join(dir, "tgt-out/.vercel/output", VERCEL_FALLBACK_FUNCTION, VERCEL_FUNCTION_ENTRY),
      );
      const s = await stat(baked.runtimeBundleRef);
      expect(s.size).toBeGreaterThan(0);
      expect(baked.bytes).toBe(s.size);
    },
    BAKE_TIMEOUT_MS,
  );

  it("refuses to bake an artifact not built from the committed repo alone (FR-013)", async () => {
    await expect(
      bakeVercelBundle(fakeArtifact({ builtFromRepoOnly: false as unknown as true }), {
        outputDir: join(dir, ".vercel/output"),
      }),
    ).rejects.toThrow(/MUST NOT reach a production DB|repo alone|builtFromRepoOnly/i);
  });
});
