/**
 * @ever-zero/deploy-container — REAL shared container-context bake tests (pricing Phase 5, plan §5.1).
 *
 * The fast tests assert the deterministic Dockerfile/.dockerignore rendering + the FR-013 refusal
 * (no Nitro, instant). The REAL bake test asserts the helper actually produces a deployable Docker
 * build context: it invokes `@ever-zero/deploy-node`'s genuine Nitro `node-server` bake and writes a
 * non-empty Dockerfile beside the baked bundle on disk. Creds-free, no network, no DB (FR-013).
 *
 * The Nitro build runs a real Rollup pass, so the bake test carries a generous timeout.
 */

import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BuildArtifact } from "@ever-zero/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  bakeContainerContext,
  DEFAULT_BASE_IMAGE,
  DEFAULT_CONTAINER_PORT,
  renderDockerfile,
  renderDockerignore,
} from "./bake.js";

const BAKE_TIMEOUT_MS = 120_000;

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [
      { route: "/", html: "<!doctype html><title>home</title>" },
      { route: "/docs", html: "<!doctype html><title>docs</title>" },
    ],
    runtimeBundleRef: "nitro://unbaked/placeholder.mjs",
    dataVersion: "data@v1",
    trafficVersion: "traffic@v1",
    builtFromRepoOnly: true,
    ...overrides,
  };
}

describe("renderDockerfile — deterministic, host-agnostic, runs the baked node-server entry", () => {
  it("emits a FROM/EXPOSE/CMD over the chosen base image + port", () => {
    const dockerfile = renderDockerfile({ baseImage: "node:26-slim", port: 3000 });
    expect(dockerfile).toContain("FROM node:26-slim");
    expect(dockerfile).toContain("EXPOSE 3000");
    expect(dockerfile).toContain("ENV PORT=3000");
    // The image runs the web-standard Nitro server entry the bundle produces.
    expect(dockerfile).toContain('CMD ["node", "server/index.mjs"]');
    // It is built from the committed artifact alone (the honesty/provenance note travels into the image).
    expect(dockerfile).toContain("committed artifact alone");
  });

  it("is deterministic — the same inputs render byte-identical output (NFR-002)", () => {
    const a = renderDockerfile({ baseImage: DEFAULT_BASE_IMAGE, port: DEFAULT_CONTAINER_PORT });
    const b = renderDockerfile({ baseImage: DEFAULT_BASE_IMAGE, port: DEFAULT_CONTAINER_PORT });
    expect(a).toBe(b);
  });

  it("honours a custom base image + port (per-cloud registry mirror / port override)", () => {
    const dockerfile = renderDockerfile({ baseImage: "my-mirror/node:26", port: 8080 });
    expect(dockerfile).toContain("FROM my-mirror/node:26");
    expect(dockerfile).toContain("EXPOSE 8080");
    expect(dockerfile).toContain("ENV PORT=8080");
  });
});

describe("renderDockerignore — keeps the scaffold + node_modules out of the image", () => {
  it("ignores node_modules and the Docker files themselves", () => {
    const ignore = renderDockerignore();
    expect(ignore).toContain("node_modules");
    expect(ignore).toContain("Dockerfile");
    expect(ignore).toContain(".dockerignore");
  });
});

describe("bakeContainerContext — REAL Nitro node-server bundle + a deployable Docker context", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-container-bake-test-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it(
    "bakes a real node-server bundle and writes a non-empty Dockerfile + .dockerignore beside it",
    async () => {
      const outputDir = join(dir, "context");
      const baked = await bakeContainerContext(fakeArtifact(), {
        outputDir,
        logLevel: 0,
      });

      // The build context root is the baked bundle's output dir (server/ + public/ live here).
      expect(baked.contextDir).toBe(outputDir);
      expect(baked.dockerfilePath).toBe(join(outputDir, "Dockerfile"));
      expect(baked.dockerignorePath).toBe(join(outputDir, ".dockerignore"));
      expect(baked.baseImage).toBe(DEFAULT_BASE_IMAGE);
      expect(baked.port).toBe(DEFAULT_CONTAINER_PORT);

      // REAL Nitro bundle: the server entry the CMD runs exists on disk and is non-empty.
      expect(baked.bundle.nitroPreset).toBe("node-server");
      expect(baked.bundle.runtimeBundleRef).toBe(join(outputDir, "server", "index.mjs"));
      const serverEntry = await stat(baked.bundle.runtimeBundleRef);
      expect(serverEntry.size).toBeGreaterThan(0);

      // REAL Dockerfile: it exists, is non-empty, and references the baked entry.
      const dockerfileStat = await stat(baked.dockerfilePath);
      expect(dockerfileStat.size).toBeGreaterThan(0);
      expect(baked.dockerfileBytes).toBe(dockerfileStat.size);
      const dockerfile = await readFile(baked.dockerfilePath, "utf8");
      expect(dockerfile).toContain('CMD ["node", "server/index.mjs"]');

      // The committed Tier-0 head was carried into the baked public dir (FR-010) — it ships in the image.
      const home = await readFile(join(outputDir, "public", "index.html"), "utf8");
      expect(home).toBe("<!doctype html><title>home</title>");
    },
    BAKE_TIMEOUT_MS,
  );

  it("refuses to bake an artifact not built from the committed repo alone (FR-013)", async () => {
    await expect(
      bakeContainerContext(fakeArtifact({ builtFromRepoOnly: false as unknown as true }), {
        outputDir: join(dir, "context"),
      }),
    ).rejects.toThrow(/MUST NOT reach a production DB|repo alone/i);
  });
});
