/**
 * @ever-zero/deploy-node — the Nitro `deno-server` / `deno-deploy` PRESETS (FR-007).
 *
 * Deno is reached HERE as stock Nitro presets, NOT as a separate `deploy-deno` package
 * (§72.6, Appendix L.5). `deno-server` is the standalone long-running process (parallel to
 * node-server); `deno-deploy` targets Deno Deploy's edge runtime. Dev/build stays on Node.
 *
 * Trace: FR-007, §72.6, Appendix L.5.
 */

import type { NitroBuildConfig } from "./node.js";

/**
 * Build the Nitro `deno-server` preset config (standalone long-running Deno process).
 * @param outputDir where to emit the build output (defaults to `.output`).
 */
export function denoServerPreset(outputDir = ".output"): NitroBuildConfig {
  return {
    preset: "deno-server",
    output: {
      dir: outputDir,
      serverDir: `${outputDir}/server`,
      publicDir: `${outputDir}/public`,
    },
  };
}

/**
 * Build the Nitro `deno-deploy` preset config (Deno Deploy edge runtime).
 * TODO(M3): deno-deploy is an edge runtime, not a long-running process; its tier mapping
 * differs from node/deno-server (no on-disk Tier-1). For the MVP `deploy-node` packages it as
 * a preset only; the edge-specific tier mapping is owned by a future edge target. (§N.2.)
 * @param outputDir where to emit the build output (defaults to `.output`).
 */
export function denoDeployPreset(outputDir = ".output"): NitroBuildConfig {
  return {
    preset: "deno-deploy",
    output: {
      dir: outputDir,
      serverDir: `${outputDir}/server`,
      publicDir: `${outputDir}/public`,
    },
  };
}
