/**
 * Contract: the instant-home critical-path policy.
 *
 * Feature 030-progressive-instant-home. The HOME page is the single render the user waits on; the live
 * preview URL returns the moment home resolves — the response NEVER blocks on the tail (§41 "the user
 * never waits for the whole site"; KEY FEATURE "Time-to-live-site is bound to one page, not the whole
 * site"; §65.1). A not-yet-built route serves a stable, crawlable skeleton until its background build
 * completes (§60, Principle 11).
 *
 * This file is the design contract; the implementation lives in packages/runtime/src/instant-home.
 */

import type { BackgroundBuild, BuildStep, PrebakeSignal } from './background-build';

// ---------------------------------------------------------------------------
// The declared site map + home selection (FR-016, D6)
// ---------------------------------------------------------------------------

export interface DeclaredRoute {
  path: string; // a stable, crawlable URL (Principle 11, NFR-006)
  intent: string; // the per-route intent the Agent renders from (grounded, §5)
  nav?: boolean; // primary nav → eligible for short-work cache-warm (FR-004)
}

export interface DeclaredSiteMap {
  routes: DeclaredRoute[];
  home: DeclaredRoute; // the selected critical-path route (FR-016)
}

/**
 * Select the critical-path "home" deterministically (FR-016, D6):
 * prefer an explicit index ('/' or '/index'); else the first declared nav route; else the first route.
 * A single-route input ⇒ home is the only route and the tail is empty (spec edge case). MUST be
 * deterministic — not a per-turn model pick.
 *
 * AS-SHIPPED (M0): `selectHome(routes: DeclaredRoute[])` takes the route ARRAY (not the whole
 * `DeclaredSiteMap`) and is exported from `@ever-zero/runtime`. Two helpers ship alongside it:
 *   - `buildSiteMap(routes): DeclaredSiteMap` — selects home and returns the map the orchestrator
 *     consumes;
 *   - `isSingleRoute(siteMap): boolean` — the degenerate no-tail short-circuit.
 * The original sketch below (taking `DeclaredSiteMap`) is kept as the conceptual contract; the as-shipped
 * signature is the array form `selectHomeFromRoutes`.
 *
 * [NEEDS CLARIFICATION: the exact rule when the intent implies no obvious landing page (a pure docs
 * set, a single-route app). M0 ships the index→nav→first ladder above as the MVP
 * rule (TODO in `select-home.ts`); the degenerate single-route case short-circuits to a no-tail
 * foreground render.]
 */
export declare function selectHome(siteMap: DeclaredSiteMap): DeclaredRoute;

/** As-shipped signature: home selection over the route ARRAY (the form implemented in `@ever-zero/runtime`). */
export declare function selectHomeFromRoutes(routes: DeclaredRoute[]): DeclaredRoute;

/** As-shipped helper: select home and return the `DeclaredSiteMap` the orchestrator consumes (FR-016). */
export declare function buildSiteMap(routes: DeclaredRoute[]): DeclaredSiteMap;

/** As-shipped helper: the degenerate single-route (no-tail) short-circuit (spec edge case). */
export declare function isSingleRoute(siteMap: DeclaredSiteMap): boolean;

// ---------------------------------------------------------------------------
// The critical-path turn (FR-001, FR-002, NFR-007)
// ---------------------------------------------------------------------------

export interface InstantHomeResult {
  /** the live preview URL — produced on HOME-resolve, never on whole-site completion (FR-001). */
  previewUrl: string;
  /** the tail, already enqueued to the BackgroundBuild seam — NOT awaited on this path (FR-002, D1). */
  tail: BackgroundTail;
}

export interface BackgroundTail {
  steps: BuildStep[]; // declared routes minus home + any Tier-3 components, ranked by `signal`
  signal: PrebakeSignal; // declared site map (bootstrap) | traffic curve (thereafter), FR-007/8/9
}

/**
 * Run the killer-demo turn (§41A). Synthesizes HOME (the single critical-path render), returns the live
 * preview URL on home-resolve, and ENQUEUES the rest of the declared site map to the background build —
 * the response does not await the tail (FR-001, FR-002, NFR-007). Short post-response work (warm the
 * nav cache, telemetry) goes through `bg.runShortWork` (FR-004); the durable multi-route tail through
 * `bg.enqueue` (FR-005).
 *
 * Home is still subject to the per-request budget (§25) and streams (delta → preview → final, §60):
 * instant-home is "one page on the critical path", not "zero latency" (NFR-007).
 *
 * AS-SHIPPED (M0): the implemented signature injects the per-route build dependencies in addition to
 * `{ siteMap, bg, signal }` — `pipeline` (the `RenderPipeline` the tail builds each route through),
 * `singleFlight` (the `SingleFlightRegistry`), `versions` (`{ kitVersion, dataVersion }` for the build
 * key), `resolveHome` (resolves HOME to its live preview URL — the one render the user waits on), and an
 * optional `warm` (the short-work nav cache-warm fn). The minimal `{ siteMap, bg, signal }` shape below
 * is the conceptual contract; the injected deps are what the runtime actually requires (they keep the
 * policy decoupled from the concrete render pipeline + driver — Principle 8).
 */
export declare function runInstantHomeTurn(args: {
  siteMap: DeclaredSiteMap;
  bg: BackgroundBuild;
  /** bootstrap (new site) ⇒ declared-site-map; thereafter ⇒ traffic-curve (FR-007, FR-008, §8.1). */
  signal: PrebakeSignal;
  // --- as-shipped (M0) injected dependencies (see note above) ---
  // pipeline: RenderPipeline;                  // the request/render tiers each tail route builds through (FR-010)
  // singleFlight: SingleFlightRegistry;        // one build per §8/§10 cache key (FR-014/15)
  // versions: { kitVersion: string; dataVersion: string };  // the build-key versions (§8/§10)
  // resolveHome: (home: DeclaredRoute) => Promise<{ previewUrl: string }>;  // resolve HOME → preview URL (FR-001)
  // warm?: (route: DeclaredRoute) => Promise<void>;          // optional short-work nav cache-warm (FR-004)
}): Promise<InstantHomeResult>;

// ---------------------------------------------------------------------------
// Per-route skeleton (FR-003, NFR-006, Principle 11)
// ---------------------------------------------------------------------------

export interface RenderedResponse {
  status: number; // 200 — a still-building route is NEVER a 404/redirect (NFR-006)
  body: string;
  headers: Record<string, string>;
}

/**
 * The cheap, stable, crawlable placeholder a not-yet-built route serves until its background build
 * completes; replaced IN PLACE by the finished render (delta → preview → final per route, §60).
 * MUST return a 200 with an indexable placeholder so every declared URL is live and crawlable from the
 * moment the preview is live (FR-003, NFR-006, Principle 11).
 *
 * AS-SHIPPED (M0) hardening details (documented additively):
 *   - the route `intent` is HTML-ESCAPED before it is interpolated into the placeholder, so a hostile
 *     intent cannot inject markup (XSS-safe skeleton);
 *   - the body carries `<meta name="robots" content="index,follow">` (indexable by default, never
 *     `noindex` — Principle 11) and `data-ever-skeleton="true"` + `data-ever-route` markers so the
 *     console/preview can detect a not-yet-built route;
 *   - the response sets the header `x-ever-build-state: building` alongside
 *     `content-type: text/html; charset=utf-8`.
 */
export declare function renderSkeleton(route: DeclaredRoute): RenderedResponse;
