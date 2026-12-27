/**
 * @ever-zero/deploy-cloudflare — REAL-code tests over the NFR-008 "fail loudly, never silently" branches of
 * `bakeWorkerArtifact` (src/bake-worker.ts lines 216-234). After the Nitro build the bake asserts the
 * Worker bundle EXISTS + is NON-EMPTY so a broken bake fails LOUDLY rather than handing the deploy step
 * a dangling/degenerate artifact (§15.3 c, NFR-008).
 *
 * These two branches are unreachable through the happy bake (the real Nitro build always writes the
 * bundle), so we drive the REAL `bakeWorkerArtifact` while stubbing ONLY its collaborators at the
 * module boundary:
 *   - `nitropack` (lazily `await import`ed) — createNitro/prepare/copyPublicAssets/build/close become
 *     no-ops, so NO real Rollup build runs (fast + deterministic, no toolchain pulled in);
 *   - `node:fs/promises` — all writes are no-ops and `stat` is controlled per-test to simulate the
 *     missing-bundle (stat throws → 224-227) and empty-bundle (size 0 → 229-233) failure shapes.
 *
 * The FR-013 repo-only refusal is already covered by the main suite; this pins the post-build
 * artifact-integrity guards. The product code under test is exercised unchanged.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BuildArtifact } from "./contract.js";

// Stub the heavy Nitro toolchain so the four-call pipeline is a no-op and the bake proceeds straight
// to the post-build integrity check without building anything.
vi.mock("nitropack", () => ({
  createNitro: vi.fn(async () => ({ close: vi.fn(async () => undefined) })),
  prepare: vi.fn(async () => undefined),
  copyPublicAssets: vi.fn(async () => undefined),
  build: vi.fn(async () => undefined),
}));

// All filesystem writes are no-ops; `stat` is the per-test control point for the integrity guard.
const statMock = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", () => ({
  mkdir: vi.fn(async () => undefined),
  mkdtemp: vi.fn(async (p: string) => `${p}XXXX`),
  rm: vi.fn(async () => undefined),
  writeFile: vi.fn(async () => undefined),
  stat: statMock,
}));

import { bakeWorkerArtifact } from "./bake-worker.js";

function repoOnlyArtifact(): BuildArtifact {
  return {
    tier0Routes: [{ route: "/", html: "<!doctype html><title>home</title>" }],
    runtimeBundleRef: "nitro://.output/server/index.mjs",
    dataVersion: "data@abc",
    trafficVersion: "traffic@def",
    builtFromRepoOnly: true,
  };
}

// Pass BOTH outputDir + scaffoldDir so the bake never needs the (mocked) mkdtemp fallback paths.
const BAKE_OPTS = { outputDir: "/tmp/cf-out", scaffoldDir: "/tmp/cf-src", logLevel: 0 } as const;

describe("bakeWorkerArtifact — post-build Worker-bundle integrity guards (NFR-008, bake-worker.ts 216-234)", () => {
  beforeEach(() => statMock.mockReset());

  it("throws when the Worker bundle cannot be stat'd after the build (stat rejects) — never silent (224-227)", async () => {
    statMock.mockRejectedValueOnce(new Error("ENOENT"));
    await expect(bakeWorkerArtifact(repoOnlyArtifact(), BAKE_OPTS)).rejects.toThrow(
      /\[deploy-cloudflare\] Nitro bake did not produce a Worker bundle/,
    );
  });

  it("names the offending preset + NFR-008 in the missing-bundle error", async () => {
    statMock.mockRejectedValueOnce(new Error("boom"));
    await expect(bakeWorkerArtifact(repoOnlyArtifact(), BAKE_OPTS)).rejects.toThrow(/NFR-008/);
    statMock.mockRejectedValueOnce(new Error("boom"));
    await expect(bakeWorkerArtifact(repoOnlyArtifact(), BAKE_OPTS)).rejects.toThrow(
      /Worker module bundle/,
    );
  });

  it("throws when the built Worker bundle is empty (size 0) — refuses a degenerate artifact (229-233)", async () => {
    statMock.mockResolvedValueOnce({ size: 0 } as unknown as Awaited<ReturnType<typeof statMock>>);
    await expect(bakeWorkerArtifact(repoOnlyArtifact(), BAKE_OPTS)).rejects.toThrow(
      /Nitro bake produced an empty Worker bundle/,
    );
  });

  it("returns the baked artifact tree when stat reports a non-empty bundle (the happy guard path)", async () => {
    statMock.mockResolvedValueOnce({ size: 4096 } as unknown as Awaited<ReturnType<typeof statMock>>);
    const baked = await bakeWorkerArtifact(repoOnlyArtifact(), BAKE_OPTS);
    expect(baked.outputDir).toBe("/tmp/cf-out");
    expect(baked.workerBundleRef.replace(/\\/g, "/")).toBe("/tmp/cf-out/server/index.mjs");
    expect(baked.bytes).toBe(4096);
  });

  it("still enforces the FR-013 repo-only invariant before any build (loud, not silent)", async () => {
    await expect(
      bakeWorkerArtifact(
        { ...repoOnlyArtifact(), builtFromRepoOnly: false as unknown as true },
        BAKE_OPTS,
      ),
    ).rejects.toThrow(/built from the committed repo|FR-013|production DB/i);
  });
});
