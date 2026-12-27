# Data Model — Instant home + background build of the tail

**Feature**: `030-progressive-instant-home` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the instant-home / background-tail domain objects from §41 (the killer demo +
the KEY FEATURE callout), §60 (streaming & progressive rendering), §8.1 (declared-site-map bootstrap +
"same machinery"), §9.3 (per-route build + heal loop), §8/§10 (tiers + cache keys), and §15.3
(portability). Types are illustrative TypeScript — the authoritative contracts live in `./contracts/`.
Every field traces to a design-doc section or a spec requirement; nothing is invented.

---

## Entity overview & relationships

```
Intent ──derives──> DeclaredSiteMap ──selectHome──> CriticalPathRoute (home)   [the ONE the user waits on]
                          │                                  │
                          │                                  └──resolve──> live preview URL  (FR-001)
                          │
                          └──minus home, ranked──> BackgroundTail ──of──> BuildStep[]   [built AFTER the URL is live]

BuildStep ──carries──> BuildKey (route + kitVersion + dataVersion)   [idempotency, FR-014]
          ──built-through──> request/render tiers (cache-first, §8) + §9.3 heal loop (FR-010)
          ──yields──> BuildOutcome  ( live | building | fell-back )   (FR-011, FR-017)
          ──until-built-serves──> Skeleton  [stable, crawlable URL]   (FR-003, NFR-006)

BackgroundBuild (the seam)  runShortWork(waitUntil/after)   [bounded post-response, FR-004]
                            enqueue(step) / resume()         [durable, retried, resumable, FR-005]
                            capabilities { durable, survivesDeploy }   [degradation explicit, D3]

PrebakeSignal  =  DeclaredSiteMap (bootstrap, eager, one-time)   (FR-007)
               |  TrafficCurve   (§8.1 steady state, thereafter)  (FR-008)
               -> the SAME prebake engine consumes whichever applies  (FR-009)
```

Critical-path summary (§41 / §65.1):

| Render | On the critical path? | When built | Ranked by |
|---|---|---|---|
| **Home** (`CriticalPathRoute`) | **yes — the only one** | foreground; preview URL returns on resolve | n/a (always first) |
| Other declared routes | no | background tail, after the URL is live | declared site map (bootstrap) → traffic (thereafter) |
| Tier-3 components | no | background tail | same |

---

## DeclaredSiteMap

The set of routes implied by the intent (the nav/IA the model derived), each with a stable URL. The
**bootstrap ranking signal** for a brand-new site (§8.1).

```ts
interface DeclaredSiteMap {
  /** every route implied by the intent — each has a stable, crawlable URL (Principle 11). */
  routes: DeclaredRoute[];
  /** the route selected as the instant-render critical path (FR-016, D6). */
  home: DeclaredRoute;
}

interface DeclaredRoute {
  path: string;            // stable URL, e.g. "/jobs" (Principle 11, NFR-006)
  intent: string;          // the per-route intent the Agent renders from (grounded, §5)
  nav?: boolean;           // part of the primary nav (drives short-work cache-warm, FR-004)
}
```

**Validation.**
- `home` MUST be one of `routes` and is selected deterministically (FR-016, D6); a single-route map ⇒
  `home` is the only route and the tail is empty (spec edge case).
- Every `path` is a stable, crawlable URL from the moment the preview is live (NFR-006, Principle 11).

---

## CriticalPathRoute (home)

The single render the user waits on — the first and only route on the killer-demo critical path. The
live preview URL returns as soon as it resolves; the response does NOT block on the tail (§41, FR-001).

```ts
interface CriticalPathRoute {
  route: DeclaredRoute;          // the selected home route
  /** resolves to the live preview URL the moment home renders (FR-001, FR-002). */
  resolve(): Promise<{ previewUrl: string }>;
}
```

**Validation.**
- The preview URL MUST be produced on home-resolve, never on whole-site completion (FR-001, NFR-007).
- Home is still subject to the per-request budget (§25) and streams (delta → preview → final, §60) —
  instant-home is "one page on the critical path," not "zero latency" (NFR-007).

---

## BackgroundTail

The ordered set of non-home routes/components produced **after** the preview URL is live (§41, §60).

```ts
interface BackgroundTail {
  steps: BuildStep[];            // declared routes minus home + any Tier-3 components, ranked
  signal: PrebakeSignal;         // declared site map (bootstrap) | traffic curve (thereafter), FR-009
}
```

**Validation.**
- The tail is **enqueued, never awaited** on the response path (FR-002, D1).
- The tail is ranked by `signal`: the **declared site map** on bootstrap (eager, one-time), the
  **traffic curve** thereafter (§8.1, FR-007/FR-008) — the *same* prebake engine consumes either (FR-009).
- For a single-route site the tail is empty (no durable job needed; spec edge case).

---

## BuildStep, BuildKey & BuildOutcome

One route/component build, run through the ordinary request/render tiers (cache-first, §8) + the §9.3
heal loop where Tier-3 is reached. The "background" part is scheduling only — there is no second
renderer (FR-010, D5).

```ts
interface BuildStep {
  route: DeclaredRoute;
  /** idempotency key — a re-run of a completed step is a no-op cache hit (FR-014). */
  key: BuildKey;
  /**
   * AS-SHIPPED additive field: the route's intent. Optional (defaults absent — existing callers
   * unaffected). Carried so a durable driver can PERSIST it and REHYDRATE the build from data after a
   * crash/redeploy (the original `build()` closure is not serializable) — FR-005/FR-020.
   */
  intent?: string;
  /** build through the request tiers + §9.3 heal loop; returns the outcome. */
  build(): Promise<BuildOutcome>;
}

/** route + kitVersion + data-version = the §8/§10 cache key (Constitution Tech Baseline). */
interface BuildKey {
  route: string;
  kitVersion: string;
  dataVersion: string;
}

type BuildOutcome =
  | { state: 'live'; tier: 0 | 1 | 2 | 3 }           // built & cached (FR-010)
  | { state: 'building' }                            // still in flight; serves a Skeleton (FR-003)
  | { state: 'fell-back'; via: 'tier2-template' | 'skeleton'; reason: 'budget' | 'ungrounded' };
                                                      // heal-budget exhausted or ungroundable (FR-011, §9.3)
```

**Validation.**
- A step is **idempotent** per `key`; a completed step re-run (crash, redeploy, concurrent request) is a
  no-op cache hit (FR-014, edge case "redeploy mid-build").
- The background tail and any concurrent on-demand request MUST **single-flight on `key`** — exactly one
  build runs per key; both paths share its result (FR-015, §8.1 stream-and-fill).
- A built artifact lands in the same two-layer cache the request path reads (Tier-0/1, §8/§10); it is
  **compiled/healed at most once** (FR-010, §9.3).
- A `fell-back` outcome ships a safe artifact, never broken code (FR-011, §9.3, Principle 3), and never
  blocks the rest of the tail (FR-011).
- Every projected output reaching a client is recovered to determinism, grounded, and policy-gated —
  off-critical-path relaxes nothing (FR-012, NFR-005, Principles 3/5/6).

---

## BackgroundBuild (the seam — `BackgroundBuildRef` provider)

The swappable runtime that runs the tail, resolved by the kernel **per deploy target** (§15.3,
Principle 8). One typed interface; three default drivers (`waitUntil`/`after()`, durable workflow,
local worker). The **declared work** travels in the repo; only the driver is target-specific (D3).

> **AS-SHIPPED:** the `BackgroundBuild` interface lives in
> `packages/runtime/src/background-tail/contracts.ts` (exported from `@ever-zero/runtime`), NOT yet in
> `@ever-zero/core`; there is NO `BackgroundBuildRef` token in `@ever-zero/plugin` yet (tasks T001/T028). Below
> `BackgroundBuild` sits an additive driver seam: a `DurableJobDriver` interface
> (`submit`/`resume`/`capabilities`), a `BackgroundBuildAdapter` (driver → `BackgroundBuild`, capabilities
> surfaced never overstated), plus `RetryPolicy`/`DEFAULT_RETRY_POLICY`, an injected `AfterResponseHook`,
> and a `StepObserver` (`onComplete`/`onAbandon`). **TWO creds-free drivers ship today:**
> - `WaitUntilDriver` (`durable-job.ts`) — serverless default, `{ durable:false, survivesDeploy:false }`,
>   via `createDefaultBackgroundBuild()`.
> - `LocalDurableDriver` (`local-durable-driver.ts`) — the creds-free durable driver for long-lived hosts,
>   `{ durable:true, survivesDeploy:<store> }`, persisted to a swappable `StepStore` (default
>   `InMemoryStepStore`), with real `submit`/`resume` (cross-restart via `makeStepRehydrator`), exposed via
>   `createLocalDurableBackgroundBuild()` and `whenIdle()` for graceful drain.
>
> Only the durable-WORKFLOW VENDOR driver (needs a live workflow engine) remains a documented seam
> (`TODO(infra)`).

```ts
interface BackgroundBuild {
  /** Short, bounded post-response work (cache-warm nav, telemetry) on waitUntil/after(). FR-004. */
  runShortWork(work: () => Promise<void>): void;

  /** Enqueue a durable, retried, resumable step. Survives a crash/redeploy per `capabilities`. FR-005. */
  enqueue(step: BuildStep): Promise<void>;

  /** Resume the remaining steps after a crash or redeploy (durable drivers only). FR-005. */
  resume(): Promise<void>;

  /** Capability flags so a degraded target is explicit, not silent (D3). */
  readonly capabilities: {
    durable: boolean;        // retries + survives the request function timeout (not waitUntil-only)
    survivesDeploy: boolean; // resumes across a redeploy (cross-deploy resume)
  };
}
```

**Validation.**
- The durable tail MUST NOT depend on the starting request function staying alive — `waitUntil` work is
  cancelled on function timeout, so the tail is handed to the durable job, not held in the request
  (FR-005, D2).
- The **declared work** (route list + order) is identical across drivers; only the driver differs
  (FR-006, §15.3, §8.1 "A portable signal").
- No durable-job vendor is baked into the core — the seam is a resolved provider (NFR-003, Principle 8);
  both shipped drivers are vendor-free, and any vendor driver lives only in `packages/plugins/background-*`.
- [NEEDS CLARIFICATION → RESOLVED in code (creds-free): Ever Zero ships its own in-house durable runner — the
  in-process `LocalDurableDriver` (`durable:true`; `survivesDeploy:true` with a file/KV `StepStore`) — so a
  long-lived host resumes across crashes/redeploys with no secret. The serverless `WaitUntilDriver` keeps
  the honest degraded path (`survivesDeploy:false`). Residual: a durable-WORKFLOW VENDOR driver where
  provisioned — the design, D3.]

---

## DurableJobDriver, LocalDurableDriver, StepStore & PersistedStep (the driver layer — AS-SHIPPED)

The swappable layer BELOW `BackgroundBuild` that actually executes the enqueued steps (FR-018, FR-020).
The `BackgroundBuildAdapter` turns any `DurableJobDriver` into a `BackgroundBuild` and surfaces its true
`capabilities`. Two creds-free drivers ship; only the durable-WORKFLOW vendor driver is still gated.

```ts
interface DurableJobDriver {
  readonly capabilities: { durable: boolean; survivesDeploy: boolean };
  /** Submit ONE step for durable, retried execution — handed off, never held in the request (FR-005). */
  submit(step: BuildStep): Promise<void>;
  /** Re-drive enqueued-but-unfinished steps after a crash/redeploy (no-op for non-durable drivers). */
  resume(): Promise<void>;
}

/** The creds-free durable driver for long-lived hosts (Node/Bun/Deno/VPS). FR-005, FR-020, D3. */
class LocalDurableDriver implements DurableJobDriver {
  // persists each step to `store`, runs build() off the request path with bounded retry,
  // resume() re-drives the unfinished set (live closure, else rehydrate from data).
  // capabilities: { durable: true, survivesDeploy: <store persists across hard restart> }
  whenIdle(): Promise<void>; // graceful drain of the in-flight tail (shutdown / deterministic tests)
}

/** A durable record of one enqueued step — enough to RECONSTRUCT the build from data on resume. */
interface PersistedStep {
  id: string;            // the §8/§10 cache-key string (primary key, FR-014)
  route: string;
  intent: string;        // so the build is rehydrated from data (the closure is not serializable)
  key: BuildKey;
  status: 'pending' | 'running' | 'done' | 'abandoned';
  attempts: number;      // spent attempts, carried across a resume (bounded retry)
  enqueuedAt: string;    // ISO 8601
  updatedAt: string;     // ISO 8601
}

/** The swappable durability backend — the ONLY thing that varies per long-lived target (D3). */
interface StepStore {
  put(step: PersistedStep): Promise<void>;
  get(id: string): Promise<PersistedStep | undefined>;
  unfinished(): Promise<PersistedStep[]>;   // the resume work set (pending|running)
  delete(id: string): Promise<void>;
  all(): Promise<PersistedStep[]>;
}
// default: InMemoryStepStore (durable within one worker process; survivesDeploy:false).
// a Node target injects a JSON-file store, a VPS/edge target a KV/Redis store (survivesDeploy:true).
// makeStepRehydrator({ pipeline, singleFlight }) rebuilds a real BuildStep from a PersistedStep on resume.
```

**Validation.**
- A driver MUST report its TRUE durability via `capabilities`, never overstated (D3). `LocalDurableDriver`
  is `durable:true` always; `survivesDeploy` reflects the store's real cross-restart persistence.
- `submit` MUST NOT block the caller — the step is handed off, not held in the request (FR-005).
- `resume()` MUST re-drive every `pending`/`running` record; replay is SAFE because the build is idempotent
  on the §8/§10 cache key (FR-014) — a completed route re-builds as a cache hit.
- The driver MUST import no platform/vendor SDK; the store is the only injected dependency (NFR-003).
- A terminal record is pruned from the store (the cache, not the ledger, holds the built result) — the
  store stays bounded.

---

## PrebakeSignal

What ranks the build steps. The **same prebake engine** (§8.1 / feature 012) consumes whichever applies
— that is the "same machinery" guarantee (FR-009).

```ts
type PrebakeSignal =
  | { kind: 'declared-site-map'; map: DeclaredSiteMap }   // bootstrap: eager, one-time (FR-007)
  | { kind: 'traffic-curve';    rollup: TrafficRollupRef }; // steady state: §8.1, thereafter (FR-008)
```

**Validation.**
- A brand-new site (no traffic) uses `declared-site-map` (FR-007); a site with accrued traffic uses
  `traffic-curve` on subsequent deploys (FR-008) — "eager-on-bootstrap, traffic-driven thereafter"
  (§8.1).
- Both signals feed the **one** prebake engine; the feature MUST NOT introduce a second build path
  (FR-009, §8.1 "the same machinery"). `TrafficRollupRef` is owned by 012-traffic-prerender (consumed).

---

## Skeleton

The cheap, stable, crawlable render a not-yet-built route serves until its build completes; replaced in
place by the finished render (delta → preview → final per route, §60).

```ts
// Conceptual shape:
interface Skeleton {
  route: string;
  /** a 200 response with a stable, indexable placeholder — never a 404 (NFR-006, Principle 11). */
  render(): RenderedResponse;
}

// AS-SHIPPED (M0): the skeleton is a FUNCTION, not an object with a `render()` method —
//   `renderSkeleton(route: DeclaredRoute): RenderedResponse` (exported from `@ever-zero/runtime`).
// The route `intent` is HTML-escaped (XSS-safe); the body carries `data-ever-skeleton="true"`,
// `data-ever-route`, `<meta name="robots" content="index,follow">`; the response sets the header
// `x-ever-build-state: building` and `content-type: text/html; charset=utf-8`.
declare function renderSkeleton(route: DeclaredRoute): RenderedResponse;
```

**Validation.**
- A still-building route serves a **200 with an indexable placeholder**, never a 404 or a redirect
  (NFR-006, Principle 11) — every declared route's URL is live and crawlable from the moment the preview
  is live.
- The skeleton is replaced **in place** by the finished render once the step completes (FR-003, §60
  "Other routes preview as skeletons and resolve as the background build completes").
- The placeholder is **HTML-escaped** so a hostile route intent cannot inject markup (M0 hardening).

---

## Persistence & facts-only invariant

- The background tail produces **cache state** (the two-layer L1/L2 cache, §8/§10) and **diffable
  `.ever/` data** (the traffic/demand rollup, §8.1 "Traffic is now Git history") — never committed
  **code** (Constitution Principle 1, §45; FR-013, NFR-004).
- The declared site map and the prebake signal are **derived/declarative data**, not wired into a build
  graph (NFR-004, Principle 9).
- A bad prebake set is a **revert, not a forensic exercise** (§8.1 "Auditable and reversible").
