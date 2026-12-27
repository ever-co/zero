/**
 * @ever-zero/deploy-container — REAL-code tests over the NFR-008 "fail loudly, never silently" branches of
 * `bakeContainerContext` (src/bake.ts lines 165-178). A broken bake MUST throw a clear,
 * package-attributed error rather than hand a cloud builder a degenerate (missing/empty) Dockerfile.
 *
 * These two branches are unreachable via the happy bake (the Dockerfile always lands), so we drive the
 * REAL `bakeContainerContext` while stubbing only its two collaborators at the module boundary:
 *   - `@ever-zero/deploy-node`'s `bakeNitroBundle` — so no real Nitro/Rollup build runs (fast, deterministic);
 *   - `node:fs/promises` `stat` — so we can simulate the post-write integrity check failing
 *     (stat throws → 170-173) or reporting an empty file (size 0 → 174-178), while `writeFile` is a no-op.
 *
 * The FR-013 repo-only refusal branch is already covered by bake.test.ts; here we assert the
 * post-bake artifact-integrity guards. The product code itself is exercised unchanged.
 */

import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { BuildArtifact } from "@ever-zero/core";

// Stub the real Nitro bake: return a fully-formed BakedBundle pointing at a fixed output dir, so
// `bakeContainerContext` proceeds to the Dockerfile write + integrity check without building anything.
const FAKE_OUT = "/tmp/ever-container-throws";
vi.mock("@ever-zero/deploy-node", () => ({
  bakeNitroBundle: vi.fn(async () => ({
    runtimeBundleRef: `${FAKE_OUT}/server/index.mjs`,
    outputDir: FAKE_OUT,
    serverDir: `${FAKE_OUT}/server`,
    publicDir: `${FAKE_OUT}/public`,
    nitroPreset: "node-server",
    bytes: 1234,
  })),
}));

// `writeFile` is a no-op (we never want to touch disk); `stat` is controlled per-test via the hoisted
// mock function so we can force the two failure shapes the integrity guard must catch.
const statMock = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", () => ({
  writeFile: vi.fn(async () => undefined),
  stat: statMock,
}));

import { bakeNitroBundle } from "@ever-zero/deploy-node";
import { writeFile } from "node:fs/promises";
import { bakeContainerContext } from "./bake.js";

const bakeNitro = bakeNitroBundle as ReturnType<typeof vi.fn>;
const write = writeFile as ReturnType<typeof vi.fn>;

function repoOnlyArtifact(): BuildArtifact {
  return {
    tier0Routes: [{ route: "/", html: "<!doctype html><title>home</title>" }],
    runtimeBundleRef: "nitro://unbaked/placeholder.mjs",
    dataVersion: "data@abc",
    trafficVersion: "traffic@def",
    builtFromRepoOnly: true,
  };
}

describe("bakeContainerContext — post-write Dockerfile integrity guards (NFR-008, bake.ts 165-178)", () => {
  it("throws when the Dockerfile cannot be stat'd after writing (stat rejects) — never silent (170-173)", async () => {
    bakeNitro.mockClear();
    write.mockClear();
    statMock.mockReset();
    statMock.mockRejectedValueOnce(new Error("ENOENT: stat failed"));

    await expect(bakeContainerContext(repoOnlyArtifact())).rejects.toThrow(
      /@ever-zero\/deploy-container: bake did not produce a Dockerfile/,
    );
    // It got far enough to actually run the (stubbed) Nitro bake + attempt the writes.
    expect(bakeNitro).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalled();
  });

  it("names the NFR-008 reference + the expected Dockerfile path in the missing-file error", async () => {
    statMock.mockReset();
    statMock.mockRejectedValueOnce(new Error("boom"));
    await expect(bakeContainerContext(repoOnlyArtifact())).rejects.toThrow(/NFR-008/);
    statMock.mockReset();
    statMock.mockRejectedValueOnce(new Error("boom"));
    await expect(bakeContainerContext(repoOnlyArtifact())).rejects.toThrow(
      new RegExp(`${FAKE_OUT.replace(/[/\\]/g, "[/\\\\]")}`),
    );
  });

  it("throws when the written Dockerfile is empty (size 0) — a degenerate context fails loudly (174-178)", async () => {
    statMock.mockReset();
    statMock.mockResolvedValueOnce({ size: 0 } as unknown as Awaited<ReturnType<typeof statMock>>);

    await expect(bakeContainerContext(repoOnlyArtifact())).rejects.toThrow(
      /@ever-zero\/deploy-container: bake produced an empty Dockerfile/,
    );
  });

  it("returns the real on-disk context when stat reports a non-empty Dockerfile (happy guard path)", async () => {
    bakeNitro.mockClear();
    statMock.mockReset();
    statMock.mockResolvedValueOnce({ size: 256 } as unknown as Awaited<ReturnType<typeof statMock>>);

    const baked = await bakeContainerContext(repoOnlyArtifact(), { baseImage: "node:26-slim", port: 3000 });
    expect(baked.contextDir).toBe(FAKE_OUT);
    expect(baked.dockerfilePath).toBe(join(FAKE_OUT, "Dockerfile"));
    expect(baked.dockerignorePath).toBe(join(FAKE_OUT, ".dockerignore"));
    expect(baked.baseImage).toBe("node:26-slim");
    expect(baked.port).toBe(3000);
    expect(baked.dockerfileBytes).toBe(256);
    expect(baked.bundle.nitroPreset).toBe("node-server");
    expect(bakeNitro).toHaveBeenCalledTimes(1);
  });

  it("forwards every optional Nitro bake knob (cwd/compatibilityDate/logLevel/outputDir) into bakeNitroBundle", async () => {
    bakeNitro.mockClear();
    statMock.mockReset();
    statMock.mockResolvedValueOnce({ size: 256 } as unknown as Awaited<ReturnType<typeof statMock>>);

    await bakeContainerContext(repoOnlyArtifact(), {
      outputDir: FAKE_OUT,
      cwd: "/work/dir",
      compatibilityDate: "2025-01-01",
      logLevel: 3,
    });

    // The shared helper passes the node-server preset + each supplied knob straight through (the
    // optional-spread branches). Nothing is dropped or coerced.
    expect(bakeNitro).toHaveBeenCalledTimes(1);
    const passed = bakeNitro.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(passed.preset).toBe("node-server");
    expect(passed.outputDir).toBe(FAKE_OUT);
    expect(passed.cwd).toBe("/work/dir");
    expect(passed.compatibilityDate).toBe("2025-01-01");
    expect(passed.logLevel).toBe(3);
  });
});
