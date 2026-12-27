/**
 * Background-tail contracts — the BackgroundBuild seam + build-step shapes (030, §41 / §60 / §8.1).
 *
 * AUTHORITATIVE SHAPE: docs/specs/030-progressive-instant-home/contracts/{background-build,
 * build-step.contract}.ts. The `BackgroundBuild` INTERFACE is owned by @ever-zero/core; the TOKEN
 * (`BackgroundBuildRef`) lives in @ever-zero/plugin; the DRIVERS (waitUntil / durable-workflow / local-
 * worker) ship as packages/plugins/background-*. The RUNTIME owns the instant-home critical-path
 * policy + the tail ORCHESTRATION (when home returns, what the tail enqueues), consuming the
 * resolved BackgroundBuild provider + the 029 heal-loop build step + the 012 prebake engine. No
 * durable-job vendor enters the runtime (NFR-003). Mirrored here STRUCTURALLY (M0 seam pattern).
 *
 * TODO(M0): collapse the seam shapes to a re-export from @ever-zero/core once published.
 */

// ---- build unit — one route/component, built through the request tiers (FR-010, §8/§9.3) ---

/** route + kitVersion + data-version = the §8/§10 cache key, used as the idempotency key (FR-014). */
export interface BuildKey {
  route: string;
  kitVersion: string;
  dataVersion: string;
}

export type BuildOutcome =
  | { state: 'live'; tier: 0 | 1 | 2 | 3 } // built & cached (compiled/healed at most once, §9.3)
  | { state: 'building' } // still in flight — the route serves a Skeleton (FR-003)
  | {
      state: 'fell-back'; // heal-budget exhausted or ungroundable (FR-011, §9.3)
      via: 'tier2-template' | 'skeleton';
      reason: 'budget' | 'ungrounded';
    };

/**
 * One route/component build. `build()` runs the SAME request/render tiers a foreground request runs
 * (cache-first, §8) + the §9.3 heal loop where Tier-3 is reached — the "background" is scheduling
 * only, NOT a second renderer (FR-010). Idempotent per `key`; single-flighted vs. on-demand (FR-014/15).
 */
export interface BuildStep {
  route: string;
  key: BuildKey;
  /**
   * The route's intent — what it is FOR (drives the Agent at render time, Principle 2). Optional and
   * additive: foreground steps need only `route`/`key`/`build`, but a durable driver persists `intent`
   * so it can REHYDRATE the build from data after a crash/redeploy (the original closure is not
   * serializable). Defaults to absent — current callers are unaffected (FR-005/FR-010).
   */
  intent?: string;
  build(): Promise<BuildOutcome>;
}

// ---- the seam (FR-004, FR-005, FR-006, NFR-003) --------------------------------------------

/** Capability flags so a degraded target is EXPLICIT, not silent (D3). */
export interface BackgroundBuildCapabilities {
  /** retries + survives the request function timeout (NOT cancelled with the request). */
  durable: boolean;
  /** resumes in-flight steps across a redeploy (cross-deploy resume). */
  survivesDeploy: boolean;
}

export interface BackgroundBuild {
  /** Short, BOUNDED post-response work (warm nav cache, telemetry) on waitUntil/after(). FR-004. */
  runShortWork(work: () => Promise<void>): void;
  /** Enqueue a durable, retried, resumable step. Handed to the durable job, not held in the request. FR-005. */
  enqueue(step: BuildStep): Promise<void>;
  /** Resume the remaining enqueued steps after a crash or redeploy (durable drivers only). FR-005. */
  resume(): Promise<void>;
  /** Which durability guarantees THIS driver provides on THIS deploy target (D3). */
  readonly capabilities: BackgroundBuildCapabilities;
}

// ---- ranking signal — the SAME prebake engine consumes either (FR-007/8/9, §8.1) -----------

/** Owned by 012-traffic-prerender (§8.1 demand rollup). Referenced as the steady-state signal. */
export interface TrafficRollupRef {
  id: string;
}

/** Owned here (the declared site map); consumed by the prebake engine on bootstrap. */
export interface DeclaredSiteMapRef {
  routes: { path: string; intent: string; nav?: boolean }[];
  home: string; // the selected critical-path route path (FR-016)
}

/**
 * What ranks the build steps. Bootstrap (brand-new site, no traffic) ⇒ declared site map, eager &
 * one-time (FR-007); thereafter ⇒ the §8.1 traffic curve (FR-008). The SAME prebake engine consumes
 * whichever applies — no second build path (FR-009).
 */
export type PrebakeSignal =
  | { kind: 'declared-site-map'; map: DeclaredSiteMapRef }
  | { kind: 'traffic-curve'; rollup: TrafficRollupRef };

// ---- the per-route build seam into the existing pipeline (consumed; owned by 003 + 029) -----

/** The request/render pipeline a foreground request uses (cache-first tiers, §8). Consumed. */
export interface RenderPipeline {
  /** Render a route through the four tiers; Tier-3 runs the §9.3 heal loop. Caches at most once. */
  render(args: { route: string; intent: string; key: BuildKey }): Promise<BuildOutcome>;
}

/** Single-flight registry keyed by the §8/§10 cache key — one build per key (FR-014/15). */
export interface SingleFlightRegistry {
  run(key: BuildKey, fn: () => Promise<BuildOutcome>): Promise<BuildOutcome>;
}
