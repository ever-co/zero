/**
 * @ever-zero/deploy-container — the SHARED OCI/Docker build-context bake helper (pricing Phase 5, plan
 * §5.1: "a shared `deploy-container` bake helper rather than duplicating Docker logic per cloud").
 *
 * Every container-shipping cloud target (`deploy-aws` ECS/Lambda-container, `deploy-azure` Container
 * Apps/Functions, `deploy-digitalocean` App Platform/Droplet) needs the SAME deliverable: a runnable
 * container image built from the committed Nitro `node-server` bundle. Rather than each plugin
 * re-implementing the Docker layout, they all call {@link bakeContainerContext} here, which:
 *   1. bakes a REAL Nitro `node-server` bundle by delegating to `@ever-zero/deploy-node`'s `bakeNitroBundle`
 *      (createNitro → prepare → copyPublicAssets → build) — the genuine, runtime-agnostic server
 *      bundle, identical to what the standalone target ships; then
 *   2. lays out a deployable Docker BUILD CONTEXT on disk next to it: a `Dockerfile` (a minimal,
 *      web-standard Node base image that runs `server/index.mjs`) + a `.dockerignore`, ready for
 *      `docker build` / a cloud builder to consume.
 *
 * HONESTY RULE (plan §5.1, NFR-006): baking is purely LOCAL and creds-free — it produces the build
 * context, it does NOT build or push an image (that is the env-gated, per-cloud privileged half that
 * runs in each target's `deploy()` and only then yields a real URL). So this helper NEVER fabricates
 * a registry ref or a host URL; it returns only the on-disk context it actually produced.
 *
 * CREDS-FREE / FR-013 / Principle 4: it reads ONLY the committed `BuildArtifact` (no production DB,
 * no network). Determinism (NFR-002): the Dockerfile + bundle are derived entirely from the committed
 * artifact, so the same artifact bakes the same context.
 *
 * Trace: FR-001/006/007/013, NFR-002/006, §15.3 d, §37, §N.2, Appendix L.1/L.5; pricing plan §5.1.
 */

import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { type BakedBundle, bakeNitroBundle } from "@ever-zero/deploy-node";
import type { BuildArtifact } from "@ever-zero/core";

/**
 * The default Node base image the generated Dockerfile runs on. A slim, web-standard, widely-mirrored
 * LTS image — overridable per cloud via {@link BakeContainerOptions.baseImage} when a host pins its own
 * registry mirror. Pinned to a MAJOR LTS line (not `latest`) so the bake is reproducible (NFR-002).
 */
export const DEFAULT_BASE_IMAGE = "node:26-slim" as const;

/** The container port the Nitro `node-server` bundle listens on by default (Nitro honours `PORT`). */
export const DEFAULT_CONTAINER_PORT = 3000 as const;

/** Options for a real local container-context bake. All optional; defaults match a creds-free CI bake. */
export interface BakeContainerOptions {
  /**
   * Where the build context (the baked bundle + Dockerfile + .dockerignore) is written. Absolute, or
   * resolved against `cwd`. Defaults to a unique temp dir so concurrent bakes never collide.
   */
  readonly outputDir?: string;
  /** Working dir a relative `outputDir` resolves against (default `process.cwd()`). */
  readonly cwd?: string;
  /** The Node base image the Dockerfile runs on (default {@link DEFAULT_BASE_IMAGE}). */
  readonly baseImage?: string;
  /** The container port to EXPOSE + bind (default {@link DEFAULT_CONTAINER_PORT}). */
  readonly port?: number;
  /** Nitro compatibility date — pins preset behaviour deterministically (default a fixed date). */
  readonly compatibilityDate?: string;
  /** Nitro log level (0 = silent; default 0 so a creds-free bake is quiet in CI). */
  readonly logLevel?: number;
}

/** The real, on-disk result of a container bake — a deployable Docker build context. */
export interface BakedContainerContext {
  /**
   * The baked Nitro `node-server` bundle that the image runs (the `@ever-zero/deploy-node` deliverable).
   * Its `runtimeBundleRef` is the `server/index.mjs` the Dockerfile `CMD` executes.
   */
  readonly bundle: BakedBundle;
  /** Absolute path of the build-context root (`<outputDir>`), the dir `docker build` is run against. */
  readonly contextDir: string;
  /** Absolute path of the generated `Dockerfile`. */
  readonly dockerfilePath: string;
  /** Absolute path of the generated `.dockerignore`. */
  readonly dockerignorePath: string;
  /** The base image the Dockerfile runs on (what was actually written). */
  readonly baseImage: string;
  /** The container port the image EXPOSEs + binds. */
  readonly port: number;
  /** Size in bytes of the produced Dockerfile (proves a real artifact, not an empty file). */
  readonly dockerfileBytes: number;
}

/**
 * Render the deterministic Dockerfile for a baked Nitro `node-server` bundle. The bundle is baked
 * directly into `<contextDir>` (its `server/` + `public/` live there), so the image just copies the
 * context in and runs the web-standard server entry. Kept tiny + host-agnostic on purpose — each
 * cloud builds/pushes THIS context with its own (env-gated) tooling.
 */
export function renderDockerfile(opts: { baseImage: string; port: number }): string {
  return (
    `# Generated by @ever-zero/deploy-container bake — the SHARED container build context (pricing §5.1).\n` +
    `# Runs the committed Nitro node-server bundle; built from the committed artifact alone (FR-013).\n` +
    `FROM ${opts.baseImage}\n` +
    `WORKDIR /app\n` +
    `ENV NODE_ENV=production\n` +
    `ENV PORT=${opts.port}\n` +
    `# The baked bundle (server/ + public/) is copied from the build context produced by the bake.\n` +
    `COPY . .\n` +
    `EXPOSE ${opts.port}\n` +
    `# Nitro's web-standard server entry — runtime-agnostic, honours PORT.\n` +
    `CMD ["node", "server/index.mjs"]\n`
  );
}

/** The `.dockerignore` that keeps the throwaway source scaffold + node_modules out of the image. */
export function renderDockerignore(): string {
  return (
    `# Generated by @ever-zero/deploy-container bake.\n` +
    `node_modules\n` +
    `Dockerfile\n` +
    `.dockerignore\n` +
    `*.log\n`
  );
}

/**
 * Bake a REAL, deployable Docker build context from the committed artifact and return the on-disk
 * paths it produced. Delegates the actual server bundle to `@ever-zero/deploy-node`'s `bakeNitroBundle`
 * (the genuine `node-server` Nitro build), then writes a `Dockerfile` + `.dockerignore` beside it.
 *
 * CREDS-FREE: building the context is local; the per-cloud IMAGE build + registry push (the
 * privileged half that yields a URL) stays env-gated in each target's `deploy()` — this helper never
 * runs it and never fabricates a registry ref or URL (NFR-006).
 *
 * @throws if the artifact was not built from the committed repo alone (FR-013) or the Nitro bake /
 *   Dockerfile write does not produce a non-empty artifact (fails LOUDLY, never silently — NFR-008).
 */
export async function bakeContainerContext(
  artifact: BuildArtifact,
  opts: BakeContainerOptions = {},
): Promise<BakedContainerContext> {
  // INVARIANT (FR-013, Principle 4): never bake an artifact that touched a live DB. `bakeNitroBundle`
  // re-checks this too, but we fail at THIS boundary with a container-specific message for clarity.
  if (artifact.builtFromRepoOnly !== true) {
    throw new Error(
      "@ever-zero/deploy-container: refusing to bake — BuildArtifact was not built from the committed " +
        "repo alone (builtFromRepoOnly !== true). The deploy build MUST NOT reach a production DB " +
        "(FR-013, Principle 4).",
    );
  }

  const baseImage = opts.baseImage ?? DEFAULT_BASE_IMAGE;
  const port = opts.port ?? DEFAULT_CONTAINER_PORT;

  // Bake the REAL node-server bundle straight into the context dir (its server/ + public/ become the
  // image's payload). Reuses the standalone bake verbatim — no duplicated Docker-vs-Nitro logic.
  const bundle = await bakeNitroBundle(artifact, {
    preset: "node-server",
    ...(opts.outputDir !== undefined ? { outputDir: opts.outputDir } : {}),
    ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
    ...(opts.compatibilityDate !== undefined ? { compatibilityDate: opts.compatibilityDate } : {}),
    ...(opts.logLevel !== undefined ? { logLevel: opts.logLevel } : {}),
  });

  const contextDir = bundle.outputDir;
  const dockerfilePath = join(contextDir, "Dockerfile");
  const dockerignorePath = join(contextDir, ".dockerignore");

  await writeFile(dockerfilePath, renderDockerfile({ baseImage, port }), "utf8");
  await writeFile(dockerignorePath, renderDockerignore(), "utf8");

  // Assert the Dockerfile exists + is non-empty so a broken bake fails loudly here rather than
  // handing a cloud builder a degenerate context (NFR-008).
  let dockerfileBytes: number;
  try {
    const s = await stat(dockerfilePath);
    dockerfileBytes = s.size;
  } catch {
    throw new Error(
      `@ever-zero/deploy-container: bake did not produce a Dockerfile at ${dockerfilePath} (NFR-008).`,
    );
  }
  if (dockerfileBytes <= 0) {
    throw new Error(
      `@ever-zero/deploy-container: bake produced an empty Dockerfile at ${dockerfilePath} (NFR-008).`,
    );
  }

  return {
    bundle,
    contextDir,
    dockerfilePath,
    dockerignorePath,
    baseImage,
    port,
    dockerfileBytes,
  };
}
