/**
 * @ever-zero/deploy-node — the Nitro `bun` PRESET (FR-007).
 *
 * Bun is reached HERE as a stock Nitro preset, NOT as a separate `deploy-bun` package
 * (§72.6 "Nitro presets (not separate pkgs, §65.3)", Appendix L.5 "develop on Node, ship
 * on any of the three"). The dev/build stays on Node; only the SHIP runtime is Bun.
 *
 * Guard: the `bun` preset must never be combined with the `vercel` target — that is enforced
 * by `deployGuards.assertPresetAllowed` before this config is ever built (NFR-008, L.5).
 *
 * Trace: FR-007, §72.6, Appendix L.5.
 */

import type { NitroBuildConfig } from "./node.js";

/**
 * Build the Nitro `bun` preset config. Same standalone-process shape as node-server, but the
 * server entry runs on the Bun runtime.
 * @param outputDir where to emit the build output (defaults to `.output`).
 */
export function bunPreset(outputDir = ".output"): NitroBuildConfig {
  return {
    preset: "bun",
    output: {
      dir: outputDir,
      serverDir: `${outputDir}/server`,
      publicDir: `${outputDir}/public`,
    },
  };
}
