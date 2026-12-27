/**
 * @ever-zero/traffic-prerender — traffic-aware pre-rendering (TPR, feature 012): the thin WIRING/POLICY
 * layer OVER the already-shipped `@ever-zero/runtime` engine.
 *
 * The TPR ENGINE (recorder, rollup, promotion loop, Tier-0 head selection, `Runtime.warm`/
 * `rollupTraffic`, the no-DB guard) is fully shipped + real-tested inside `@ever-zero/runtime`. This package
 * does NOT reimplement any of it — it RE-EXPORTS the engine (so consumers have one import site) and
 * adds only the genuinely-missing glue the runtime deliberately left to a swappable layer:
 *
 *   - {@link selectPrebakeTargetsWithPolicy} / {@link reproducibleKey} — the richer head bound
 *     (coverage → hard cap 200 → bake budget → cold-start seed) + the FR-010 reproducible key;
 *   - {@link FsTrafficStore} — the dated `.ever/traffic/summary@<date>.json` + `latest.json` write-back
 *     (FR-003/004/011), corruption-safe reads → empty head (D4);
 *   - {@link diffHeads} — the cross-cycle `PromotionEvent[]` (the reviewer's enter/leave-the-head diff);
 *   - {@link TrafficConfigSchema} / {@link parseTrafficConfig} — the `ever.yml` `traffic:` validator;
 *   - {@link normalizeHostAnalytics} — re-exported from `@ever-zero/runtime` (the runtime owns the merge,
 *     FR-013); the deploy-cloudflare adapter delegates to it (its TODO(M3) is now honoured);
 *   - {@link trafficPrerenderPlugin} — the `definePlugin` object (config schema + capability scope).
 *
 * Everything is additive (Constitution: improve-additively-never-remove): the runtime keeps its
 * exports byte-for-byte; this package only ADDS the wiring above + the one runtime normaliser export.
 *
 * See Ever_Framework_Design.pdf §8/§8.1, §45, §76.6; docs/specs/012-traffic-prerender/.
 */

/* ----------------------------------------------------------------- (a) the runtime engine, re-exported */

export {
  // recorder + rollup
  TrafficRecorder,
  rollup,
  validateArtifact,
  safeValidateArtifact,
  TrafficArtifactSchema,
  StrictTrafficArtifactSchema,
  RouteDemandSchema,
  TRAFFIC_ARTIFACT_VERSION,
  // promotion loop
  PromotionEngine,
  PROMOTIONS,
  isLegalPromotion,
  DEFAULT_PREBAKE_THRESHOLD,
  // rank + head select + the no-DB guard
  selectPrebakeTargets,
  assertCommittedOnly,
  DEFAULT_PREBAKE_HEAD,
  // the runtime-owned host-analytics normaliser (FR-013, the deploy-cloudflare TODO(M3) target)
  normalizeHostAnalytics,
  // the shared deterministic hash the reproducible key reuses
  fnv1a32,
  fnv1a32Base36,
  // the warm/rollup error taxonomy
  WarmReachedDbError,
} from "@ever-zero/runtime";
export type {
  DemandSignal,
  RouteDemand,
  TrafficArtifact,
  Promotion,
  PrebakeTarget,
  RollupOptions,
  RouteManifest,
  RenderTier,
  HostAnalyticsRow,
  NormalizeHostAnalyticsOptions,
} from "@ever-zero/runtime";

/* --------------------------------------------------------------------- (b) the new wiring/policy glue */

// HeadPolicy — the richer FR-016/D2 bound (coverage → cap → budget → seed) + the FR-010 reproducible key.
export {
  selectPrebakeTargetsWithPolicy,
  reproducibleKey,
  DEFAULT_HEAD_POLICY,
  ABSOLUTE_MAX_HEAD,
  type HeadPolicy,
  type PolicyHeadResult,
} from "./policy/head-policy.js";

// TrafficStore — the dated `.ever/traffic/` write-back (FR-003/004/011), corruption-safe reads (D4).
export {
  FsTrafficStore,
  nodeTrafficStoreFs,
  summaryFileName,
  summaryDateToken,
  TRAFFIC_DIR,
  LATEST_FILE,
  SUMMARY_PREFIX,
  type TrafficStore,
  type TrafficStoreFs,
  type FsTrafficStoreOptions,
  type WriteSummaryResult,
} from "./store/traffic-store.js";

// PromotionEvent[] cross-cycle diff (FR-008) — the reviewer's enter/leave-the-head list.
export {
  diffHeads,
  type PromotionEvent,
  type DiffHeadsOptions,
} from "./promote/promotion-diff.js";

// TrafficConfig — the `ever.yml` `traffic:` block validator (vendored from the contract).
export {
  TrafficConfigSchema,
  HeadPolicySchema,
  DemandSourceIdSchema,
  RouteSchema,
  parseTrafficConfig,
  safeParseTrafficConfig,
  type TrafficConfig,
  type HeadPolicyConfig,
} from "./config/traffic-config.js";

/* ----------------------------------------------------------------------------------- (c) the plugin */

export {
  trafficPrerenderPlugin,
  trafficConfigSchema,
  TRAFFIC_PREBAKE_PLUGIN_NAME,
  TRAFFIC_PREBAKE_NEEDS,
  TRAFFIC_ANALYTICS_SECRET,
} from "./plugin.js";

export { default } from "./plugin.js";
