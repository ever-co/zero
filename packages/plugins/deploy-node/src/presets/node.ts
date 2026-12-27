/**
 * @ever-zero/deploy-node — the Nitro `node-server` preset config (the default standalone runtime).
 *
 * Produces a standalone, long-running, web-standard Node server that can sit behind any
 * reverse proxy (contract Acceptance #4, FR-006, §15.3 d). Tier-0 is served from a static
 * directory; Tier-1 + semantic cache live on disk or Redis (the orthogonal CacheProvider).
 *
 * We touch only the stable Nitro fields (`preset`, `output.dir`); the v3 beta surface may
 * churn (plan.md "Risks: Nitro v3 is in beta") so preset selection is wrapped behind this
 * module to absorb that churn in the plugin, never in core (NFR-007).
 *
 * Trace: §37, §N.2, Appendix L.1 Table 34, FR-006.
 */

import type { CacheDriverChoice, TierMapping } from "../deploy-target.js";

/**
 * The minimal, runtime-agnostic Nitro build config this plugin emits. Kept as a local
 * structural type (a subset of nitropack's `NitroConfig`) so our code typechecks even as the
 * upstream beta type churns; the object we produce is a valid `NitroConfig` literal.
 */
export interface NitroBuildConfig {
  /** Nitro deploy preset — the deploy mechanism (FR-007, §37). */
  preset: string;
  /** Where the build output is written (consumed by the deploy step). */
  output?: { dir?: string; serverDir?: string; publicDir?: string };
  /** Per-preset extras (e.g. node-server entry, bun/deno flags). Kept open for beta churn. */
  [key: string]: unknown;
}

/** The standalone-process tier mapping shared by all `deploy-node` presets (§15.3 d, §37). */
export function nodeTierMapping(cacheDriver: CacheDriverChoice): TierMapping {
  // Tier-1 maps to redis when chosen, otherwise the on-disk store (§15.3 d).
  const tier1: TierMapping["tier1"] = cacheDriver === "redis" ? { kind: "redis" } : { kind: "disk" };
  return {
    tier0: { kind: "node-static-dir" },
    tier1,
    pipeline: "long-running-process",
  };
}

/**
 * Build the Nitro `node-server` preset config.
 * @param outputDir where to emit the build output (defaults to `.output`, Nitro's convention).
 */
export function nodeServerPreset(outputDir = ".output"): NitroBuildConfig {
  return {
    preset: "node-server",
    output: {
      dir: outputDir,
      // node-server emits the server entry under server/ and the Tier-0 static head under public/.
      serverDir: `${outputDir}/server`,
      publicDir: `${outputDir}/public`,
    },
    // The web-standard node-server entry is long-running (NOT a serverless handler) — §15.3 d.
    node: true,
  };
}
