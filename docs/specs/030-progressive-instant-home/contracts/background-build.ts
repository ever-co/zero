/**
 * Contract: BackgroundBuild — the portable seam that runs the background tail.
 *
 * Feature 030-progressive-instant-home. The home page is the single critical-path render; everything
 * else (the declared routes + Tier-3 components) is produced by a background build AFTER the preview
 * URL is live (§41 KEY FEATURE, §60). Post-response work is split by durability: short bounded work on
 * the platform after-response hook (waitUntil / Next after()), the durable multi-route tail as a
 * retried, resumable job (§60: "a crash or deploy never loses it"). The whole thing sits behind ONE
 * typed seam so it is swappable per deploy target without touching the core (§15.3, Principle 8); the
 * DECLARED work travels in the repo, only the driver is target-specific (§8.1 "A portable signal").
 *
 * This file is the design contract. The TARGET ownership is: interface in @ever-zero/core; token in
 * @ever-zero/plugin (BackgroundBuildRef); drivers as packages/plugins/background-* (waitUntil /
 * durable-workflow / local-worker). The core carries NO durable-job vendor dependency (NFR-003).
 *
 * AS-SHIPPED — what actually exists in the repo today (drift vs. the target ownership above):
 *   - The `BackgroundBuild` interface (+ `BuildStep`/`BuildKey`/`BuildOutcome`/`PrebakeSignal`/
 *     `RenderPipeline`/`SingleFlightRegistry`) lives in `packages/runtime/src/background-tail/
 *     contracts.ts` and is exported from `@ever-zero/runtime`. It is NOT yet in `@ever-zero/core`, and there is
 *     NO `BackgroundBuildRef` token in `@ever-zero/plugin` yet (the token + kernel/`ever.yml` resolution are
 *     tasks T001/T028). `contracts.ts` carries a `TODO(M0): collapse the seam shapes to a re-export
 *     from @ever-zero/core once published`.
 *   - The three `packages/plugins/background-*` driver packages do NOT yet exist as separate packages.
 *     Instead the runtime ships an in-runtime driver seam with TWO creds-free drivers:
 *       • `durable-job.ts`:
 *         - `DurableJobDriver` — the typed per-target driver seam (`submit(step)` / `resume()` /
 *           `capabilities`);
 *         - `WaitUntilDriver` — the DEFAULT serverless driver (runs each step on an injected
 *           `AfterResponseHook` with bounded `RetryPolicy`; honest `capabilities: { durable:false,
 *           survivesDeploy:false }`; no-op `resume()`);
 *         - `BackgroundBuildAdapter` — turns any `DurableJobDriver` into a `BackgroundBuild` (short work
 *           on the hook; the durable tail handed to the driver; capabilities surfaced, never overstated);
 *         - `createDefaultBackgroundBuild()` — the out-of-the-box serverless wiring;
 *         - `immediateAfterResponseHook` / `RetryPolicy` / `DEFAULT_RETRY_POLICY` / `StepObserver`
 *           (`onComplete`/`onAbandon`) / `stepIdempotencyKey` — the support seams.
 *       • `local-durable-driver.ts` (the CREDS-FREE durable driver for long-lived hosts):
 *         - `LocalDurableDriver` — persists each step to a swappable `StepStore`, runs build() off the
 *           request path with bounded retry, and RE-DRIVES the unfinished set on `resume()` after a
 *           crash/redeploy (in-process via the live closure, or cross-restart via a `StepRehydrator`);
 *           honest `capabilities: { durable:true, survivesDeploy:<store persists across restart> }`;
 *         - `StepStore` / `InMemoryStepStore` / `PersistedStep` / `PersistedStepStatus` — the persisted
 *           ledger seam (default in-memory; file/KV stores drop in, flipping `survivesDeploy`);
 *         - `StepRehydrator` / `makeStepRehydrator({ pipeline, singleFlight })` — rebuild a `BuildStep`
 *           from a `PersistedStep` for cross-restart resume (the closure is not serializable);
 *         - `createLocalDurableBackgroundBuild()` — the long-lived-host out-of-the-box wiring;
 *           `persistedStepId` + `whenIdle()` (graceful drain) support seams.
 *     The runtime carries NO platform/vendor SDK (the `AfterResponseHook` and `StepStore` are injected —
 *     NFR-003 holds for both drivers). Only the durable-WORKFLOW VENDOR driver (Vercel Workflows /
 *     Temporal / Cloudflare Workflows — needs a live workflow engine) remains a documented seam/TODO,
 *     per the now-narrowed D3 `[NEEDS CLARIFICATION]`.
 */

// ---------------------------------------------------------------------------
// Build unit — one route/component, built through the ordinary request tiers (FR-010, §8/§9.3)
// ---------------------------------------------------------------------------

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
 * (cache-first, §8) + the §9.3 heal loop where Tier-3 is reached — the "background" is scheduling only,
 * NOT a second renderer (FR-010, D5). Idempotent per `key`; single-flighted vs. on-demand (FR-014/15).
 */
export interface BuildStep {
  route: string;
  key: BuildKey;
  /**
   * AS-SHIPPED additive field (optional; defaults absent — existing callers unaffected): the route's
   * intent, carried so a durable driver can PERSIST it and REHYDRATE the build from data after a
   * crash/redeploy (the original `build()` closure is not serializable). FR-005/FR-020.
   */
  intent?: string;
  build(): Promise<BuildOutcome>;
}

// ---------------------------------------------------------------------------
// The seam (FR-004, FR-005, FR-006, NFR-003)
// ---------------------------------------------------------------------------

/**
 * Capability flags so a degraded target is EXPLICIT, not silent (D3). A
 * waitUntil-only target has `durable: false` (no retry across the function timeout) and
 * `survivesDeploy: false` (no cross-deploy resume); a durable-workflow target sets both true.
 */
export interface BackgroundBuildCapabilities {
  /** retries + survives the request function timeout (NOT cancelled with the request, §60). */
  durable: boolean;
  /** resumes in-flight steps across a redeploy (cross-deploy resume). */
  survivesDeploy: boolean;
}

export interface BackgroundBuild {
  /**
   * Short, BOUNDED post-response work — warm the cache for the 2-3 immediate nav targets, write the
   * first-render telemetry — on the platform after-response hook (waitUntil / Next after()). Bounded
   * by one function's duration; MUST NOT extend the user-visible response and MUST NOT be used for the
   * route tail (cancelled on function timeout). FR-004.
   */
  runShortWork(work: () => Promise<void>): void;

  /**
   * Enqueue a durable, retried, resumable step. The step is HANDED to the durable job — it MUST NOT be
   * held in the starting request (which may time out). A crash or redeploy mid-build resumes the
   * remaining steps rather than restarting/losing them (FR-005, §60). A re-run of a completed step is a
   * no-op cache hit (FR-014).
   */
  enqueue(step: BuildStep): Promise<void>;

  /** Resume the remaining enqueued steps after a crash or redeploy (durable drivers only). FR-005. */
  resume(): Promise<void>;

  /** Which durability guarantees THIS driver provides on THIS deploy target (D3). */
  readonly capabilities: BackgroundBuildCapabilities;
}

// ---------------------------------------------------------------------------
// Ranking signal — the SAME prebake engine consumes either (FR-007, FR-008, FR-009, §8.1)
// ---------------------------------------------------------------------------

/** Owned by 012-traffic-prerender (§8.1 demand rollup). Referenced here as the steady-state signal. */
export interface TrafficRollupRef {
  id: string;
}

/** Owned here (the declared site map); consumed by the prebake engine on bootstrap. */
export interface DeclaredSiteMapRef {
  routes: { path: string; intent: string; nav?: boolean }[];
  home: string; // the selected critical-path route path (FR-016)
}

/**
 * What ranks the build steps. Bootstrap (a brand-new site, no traffic) ⇒ declared site map, eager &
 * one-time (FR-007); thereafter ⇒ the §8.1 traffic curve (FR-008). The SAME prebake engine consumes
 * whichever applies — no second build path (FR-009, §8.1 "the same machinery").
 */
export type PrebakeSignal =
  | { kind: 'declared-site-map'; map: DeclaredSiteMapRef }
  | { kind: 'traffic-curve'; rollup: TrafficRollupRef };

// ---------------------------------------------------------------------------
// AS-SHIPPED (M0) additive seams — the driver layer below `BackgroundBuild` (durable-job.ts).
// Documented here so the contract stays ahead of the implementation; not yet extracted to plugins.
// ---------------------------------------------------------------------------

/** Bounded retry policy for a step (FR-005 "retried within a bounded budget"). */
export interface RetryPolicy {
  /** Total attempts per step, INCLUDING the first (>= 1). */
  readonly maxAttempts: number;
  /** Optional delay (ms) before a retry. */
  readonly backoffMs?: number;
}

/** The host's after-response hook (Vercel `waitUntil` / Next `after` / Cloudflare `ctx.waitUntil`). Injected — the runtime imports no platform SDK (NFR-003). */
export type AfterResponseHook = (work: () => Promise<void>) => void;

/** Observability hook for a step's terminal result (telemetry / the console build state). */
export interface StepObserver {
  onComplete?(step: BuildStep, outcome: BuildOutcome, attempts: number): void;
  /** Called when a step is abandoned after exhausting its retry budget (FR-005/FR-011). */
  onAbandon?(step: BuildStep, error: unknown, attempts: number): void;
}

/**
 * The swappable durable-job DRIVER seam — the layer that EXECUTES the enqueued steps (the per-target
 * swap point below `BackgroundBuild`). Each deploy target provides one; the default is `WaitUntilDriver`.
 * A driver advertises its real durability via `capabilities` (D3) — never overstated.
 */
export interface DurableJobDriver {
  readonly capabilities: BackgroundBuildCapabilities;
  /** Submit ONE step for durable, retried execution — handed off, never held in the request (FR-005). */
  submit(step: BuildStep): Promise<void>;
  /** Resume any enqueued-but-unfinished steps after a crash/redeploy (no-op for non-durable drivers). */
  resume(): Promise<void>;
}

// ---------------------------------------------------------------------------
// AS-SHIPPED — the CREDS-FREE durable driver for long-lived hosts (local-durable-driver.ts).
// Ever Zero's own minimal durable-job provider behind the seam: real submit/resume, no vendor, no secret
// (FR-005, FR-020, D3). The durable-WORKFLOW VENDOR driver remains an interface-gated seam.
// ---------------------------------------------------------------------------

/** The lifecycle state of one persisted build step (FR-005 durable record). */
export type PersistedStepStatus = 'pending' | 'running' | 'done' | 'abandoned';

/**
 * A durable record of one enqueued step — `route`/`intent`/`key` are enough to RECONSTRUCT the build
 * via the injected re-render pipeline on resume (the closure is not serialized across a redeploy).
 */
export interface PersistedStep {
  /** the §8/§10 cache-key string — the durable primary key (FR-014). */
  readonly id: string;
  readonly route: string;
  readonly intent: string;
  readonly key: BuildKey;
  status: PersistedStepStatus;
  /** attempts already spent (for bounded retry across a resume). */
  attempts: number;
  enqueuedAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

/**
 * The swappable durability backend — the ONLY thing that varies per long-lived target (D3). Default is
 * in-memory (durable within one worker process); a Node target injects a file store, a VPS/edge target a
 * KV/Redis store. NONE is required to compile or test; the driver never reaches a vendor SDK (NFR-003).
 */
export interface StepStore {
  put(step: PersistedStep): Promise<void>;
  get(id: string): Promise<PersistedStep | undefined>;
  /** records NOT in a terminal state (`pending`|`running`) — the resume work set. */
  unfinished(): Promise<PersistedStep[]>;
  delete(id: string): Promise<void>;
  all(): Promise<PersistedStep[]>;
}

/** Rebuild a step's `build()` from its persisted record for cross-restart resume (FR-005/FR-010). */
export type StepRehydrator = (record: PersistedStep) => BuildStep;

/**
 * The creds-free LOCAL durable driver. Runs steps on a long-lived worker (not the cancelled
 * after-response hook), persists each step's lifecycle to a `StepStore`, and re-drives the unfinished
 * set on `resume()` — so it honestly reports `durable:true` (and `survivesDeploy` per the store). It is
 * the portable, credential-free fallback that gives the tail real resume semantics out of the box.
 * AS-SHIPPED: `LocalDurableDriver` + `createLocalDurableBackgroundBuild()` + `makeStepRehydrator()` +
 * `persistedStepId()` + `whenIdle()` in `local-durable-driver.ts`.
 */
export interface LocalDurableDriver extends DurableJobDriver {
  /** Resolve once no build is in flight — a graceful-drain hook (worker shutdown / deterministic tests). */
  whenIdle(): Promise<void>;
}

// ---------------------------------------------------------------------------
// The token (TARGET: lives in @ever-zero/plugin; interface owned by @ever-zero/core) — selected per deploy target.
// ---------------------------------------------------------------------------

declare const __provider: unique symbol;
/** A typed provider ref (compile-time identity; imported, never a string — like every Ever Zero provider). */
export interface ProviderRef<T> {
  readonly id: string;
  readonly [__provider]: T;
}

/**
 * Selected per deploy target in ever.yml; resolved once at boot by the kernel (Principle 8/9, §31).
 *
 * AS-SHIPPED (M0): this token is NOT yet defined in `@ever-zero/plugin` (tasks T001) and `ever.yml`
 * resolution is NOT yet wired (tasks T028). At M0 the `BackgroundBuild` is constructed directly via
 * `createDefaultBackgroundBuild()` (exported from `@ever-zero/runtime`). The token below is the target shape.
 */
export declare const BackgroundBuildRef: ProviderRef<BackgroundBuild>;
