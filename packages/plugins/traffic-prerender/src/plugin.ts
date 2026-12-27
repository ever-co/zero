/**
 * The `@ever-zero/traffic-prerender` PLUGIN object (§31/§32, FR-012/013/015, Constitution P8/P9).
 *
 * Selected by token in `ever.yml`, this plugin is the TPR wiring/policy layer over the runtime engine.
 * It is intentionally THIN:
 *   - it OWNS the operator-facing `traffic:` config schema ({@link TrafficConfigSchema}) — the
 *     declarative block the kernel validates (P9: config is data, never code);
 *   - it DECLARES its least-privilege capability scope ({@link TRAFFIC_PREBAKE_NEEDS}) — it writes the
 *     `.ever/traffic/` artifact path and reads the analytics token BY NAME, nothing more (P9, FR-014);
 *   - it documents that the demand signal already flows on the runtime's `request:served` hook bus —
 *     so there is NO hot-path tap to add here (the engine owns it; this layer consumes the OUTPUTS:
 *     `rollupTraffic`/`warm`, via the CLI verbs + the store/policy in this package).
 *
 * The prebake DECISION + the traffic SIGNAL belong to the runtime (travel with the repo), not the
 * deploy platform (FR-015) — so this plugin adds NO provider that would move that decision off-repo.
 *
 * Grounding: §31 Listing 14, §32, FR-012/013/015, Constitution P8/P9; data-model.md §6 (DemandSource).
 * Nothing invented.
 */

import { definePlugin } from "@ever-zero/plugin";
// `HostResourceNeeds` is the core-owned least-privilege resource shape (P9, FR-014). `@ever-zero/plugin`
// re-exports it internally but not from its barrel, so import it from its canonical home in `@ever-zero/core`.
import type { HostResourceNeeds } from "@ever-zero/core";

import { TrafficConfigSchema } from "./config/traffic-config.js";
import { TRAFFIC_DIR } from "./store/traffic-store.js";

/** The package name — the token `ever.yml` selects this plugin by (mirrors @ever-zero/catalog's alias). */
export const TRAFFIC_PREBAKE_PLUGIN_NAME = "@ever-zero/traffic-prerender";

/** The by-name analytics secret this plugin's host-ingest path resolves (never stored in ever.yml, P9). */
export const TRAFFIC_ANALYTICS_SECRET = "CF_ZONE_ANALYTICS_TOKEN";

/**
 * The least-privilege capability scope this plugin declares (Constitution P9, FR-014): it WRITES the
 * in-repo `.ever/traffic/` artifact directory and READS the analytics token by NAME. It reaches no
 * production DB (FR-009) and no host other than the analytics API the deploy-layer adapter already
 * declares. `filesystem` is the relative `.ever/` write path the {@link FsTrafficStore} lays out under.
 */
export const TRAFFIC_PREBAKE_NEEDS: HostResourceNeeds = {
  // The committed traffic artifact dir, relative to the data repo's `.ever/` root (data, never code).
  filesystem: [`.ever/${TRAFFIC_DIR}`],
  // By-NAME only (P9): the optional host-analytics token; the in-repo log is the creds-free default.
  secrets: [TRAFFIC_ANALYTICS_SECRET],
};

/**
 * The `@ever-zero/traffic-prerender` plugin. It carries the `traffic:` config schema reference + the
 * declared capability scope; it provides no swappable provider and taps no hot-path hook (the runtime
 * already emits the `request:served` demand signal — this layer consumes the rollup/warm OUTPUTS via
 * the CLI verbs + the store/policy/diff in this package). Loaded by token in `ever.yml`.
 *
 * `apply: "build"` — TPR's active surface is the build/warm prebake cycle (the rollup write-back runs
 * on a schedule; the head selection runs at build). It contributes nothing to the live request hot path.
 */
export const trafficPrerenderPlugin = definePlugin({
  name: TRAFFIC_PREBAKE_PLUGIN_NAME,
  apply: "build",
});

/**
 * The config-schema descriptor the kernel reads to validate the `ever.yml` `traffic:` block. Exposed
 * separately (the `EverPlugin` shape carries no schema field today) so the kernel/CLI can validate
 * operator config against {@link TrafficConfigSchema} at boot — the single owner of the block's shape.
 */
export const trafficConfigSchema = TrafficConfigSchema;

export default trafficPrerenderPlugin;
