/**
 * @ever-zero/shadow · boot.ts — the end-to-end boot seam that assembles the shadow loop (014; T043).
 *
 * §24.6 / FR-002 / FR-004 / FR-017 / R1 / NFR-003 / NFR-008. This is the ONE place the shadow request
 * loop is assembled end-to-end. When the `shadow` token is selected (ever.yml, R1), the kernel boot
 * calls {@link bootShadowLoop} with the deployment's declared origin + the token-resolved AgentProvider
 * / RenderEngine / storage driver / (optional) reviewable-commit GitProvider, and gets back:
 *
 *   1. `shadow` — the {@link ShadowLoopConfig} the runtime's `createRuntime` consumes as `config.shadow`
 *      (the `proxy` + `cutover` the shadow-aware request branch, `makeShadowHandle`, routes through).
 *      This is what makes the runtime's shadow branch LIVE rather than dead: without a real config the
 *      `makeShadowHandle` seam is never reached (the gap T043 closes).
 *   2. the assembled loop handles (`observer` / `learner` / `renderer` / `scorer` / `cutover` /
 *      `storage`) so the off-hot-path observe→learn→render→score→cut-over cycle runs for real against
 *      the SAME store the runtime + `0 shadow` verbs share (NFR-002).
 *
 * The eight building blocks (proxy-handler / observer / privacy-gate / learner / shadow-renderer /
 * parity-scorer / cutover-controller / storage) are wired from the plugin's own factories — the Agent
 * is reached ONLY through the injected `AgentProvider` (NFR-008) and the render path ONLY through the
 * injected `RenderEngine` (NFR-003); no vendor SDK is imported here. The proxy's off-hot-path `observe`
 * hook is wired to the assembled observer, and its `collectUpstream` (when supplied) feeds the FR-004
 * upstream-call association. The least-privilege grant is derived from the origin via
 * {@link declaredCapabilities} and returned for the kernel to enforce (R1, FR-015).
 */

import type { AgentProvider, RenderEngine } from "@ever-zero/core";
import type {
  OriginSite,
  ShadowDomain,
  CutoverBar,
  UpstreamCall,
  ObservationInput,
  LearnedRoute,
  ShadowRender,
  ParityScore,
} from "@ever-zero/core/shadow";
import { CUTOVER_BAR_DEFAULT } from "@ever-zero/core/shadow";
import { createStorage, type Storage } from "unstorage";
import memoryDriver from "unstorage/drivers/memory";
import { createShadowStorage, type ShadowStorage } from "./storage.js";
import { createPrivacyGate } from "./privacy-gate.js";
import { createObserver } from "./observer.js";
import { createProxyHandler } from "./proxy-handler.js";
import { createLearner } from "./learner.js";
import { createShadowRenderer } from "./shadow-renderer.js";
import { createParityScorer } from "./parity-scorer.js";
import {
  createCutoverController,
  type FactsCommitter,
  type ShadowCutoverControllerExt,
} from "./cutover-controller.js";
import { declaredCapabilities, type DeclaredCapabilities } from "./index.js";

// ---------------------------------------------------------------------------
// The structural config the runtime's shadow branch consumes (config.shadow).
// ---------------------------------------------------------------------------

/**
 * The structural shape `@ever-zero/runtime`'s `createRuntime` reads as `config.shadow` (mirrors the runtime's
 * `ShadowRuntimeConfig`; defined here so `@ever-zero/shadow` does NOT runtime-depend on `@ever-zero/runtime` —
 * the dependency arrow is runtime→(structural), never shadow→runtime). The `proxy` + `cutover` the
 * runtime threads into `makeShadowHandle` are the plugin's own assembled objects.
 */
export interface ShadowLoopConfig {
  readonly proxy: {
    readonly origin: { readonly url: string; readonly reachable: boolean; readonly tenantId?: string };
    handle(req: Request): Promise<Response>;
    cutoverRoutes(): ReadonlySet<string>;
  };
  readonly cutover: {
    onOriginUnavailable(routePattern: string): Promise<Response>;
  };
  readonly isOriginAvailable?: (req: Request) => boolean | Promise<boolean>;
  readonly routeKey?: (req: Request) => string;
}

// ---------------------------------------------------------------------------
// bootShadowLoop input + result
// ---------------------------------------------------------------------------

/** The renderer surface {@link createShadowRenderer} returns (render + owner-only access guard). */
type AssembledRenderer = {
  render(route: LearnedRoute): Promise<ShadowRender>;
  isVisitorAllowed(req: Request): boolean;
};
/** The scorer surface {@link createParityScorer} returns. */
type AssembledScorer = {
  score(input: { route: LearnedRoute; render: ShadowRender; origin: OriginSite }): Promise<ParityScore>;
};

/** Input to {@link bootShadowLoop} — the token-resolved dependencies + the deployment's origin (R1). */
export interface BootShadowLoopInput {
  /** The live origin base URL the proxy fronts (its host is the SOLE network grant — R1/FR-015). */
  readonly origin: string;
  /** The tenant the loop scopes to (isolation boundary; FR-015). DEFAULT `"default"`. */
  readonly tenantId?: string;
  /** The render Agent, reached ONLY through this injected provider (NFR-008). */
  readonly agent: AgentProvider;
  /** The deterministic render engine, INJECTED (json-render IR lowering; NFR-003). */
  readonly engine: RenderEngine;
  /** The owner-only shadow domain renders are published on (NFR-005). */
  readonly shadowDomain: ShadowDomain;
  /**
   * The unstorage driver the corpus + parity series + route catalog persist through (NFR-002). DEFAULT
   * = an in-process memory store (creds-free). Threading the SAME driver here and into
   * {@link createShadowRuntime} is what makes the runtime loop + `0 shadow` verbs share ONE corpus.
   */
  readonly driver?: Storage;
  /** The owner-configured cut-over bar. DEFAULT {@link CUTOVER_BAR_DEFAULT}. */
  readonly bar?: CutoverBar;
  /** Secret names the deployment references by name (never a value — R1/FR-015). */
  readonly secrets?: readonly string[];
  /**
   * OPTIONAL reviewable-commit GitProvider seam (T045 / FR-017). When supplied, a cleared cut-over
   * commits ONLY the confirmed FACTS (route config + kit schemas + bound data-source ref) into `.ever/`
   * — never the corpus/render/code (NFR-002). Absent it, the cut-over is storage-only.
   */
  readonly factsWriter?: FactsCommitter;
  /** The commit author the facts writer stamps (T045). */
  readonly author?: { name: string; email: string };
  /** The min per-route corpus pair count for a route to be "warm" (R5). DEFAULT 1. */
  readonly coldThreshold?: number;
  /** Whether the origin is initially reachable (informs the R4 fallback). DEFAULT true. */
  readonly originReachable?: boolean;
  /**
   * OPTIONAL upstream-call collector (FR-004). Threaded into the proxy so an SPA XHR/headless back-end
   * call the exchange fanned out to is captured OFF the hot path and associated with the request it
   * served (the endpoint→route call graph the learner infers `candidateTools` from — FR-008). DEFAULT
   * = none observed (the byte-faithful proxy alone cannot see an SPA's own XHRs).
   */
  readonly collectUpstream?: (
    req: Request,
    res: Response,
  ) => readonly UpstreamCall[] | Promise<readonly UpstreamCall[]>;
  /** Optional visitor-class override for the proxy's observation (defaults to the privacy gate). */
  readonly classify?: (req: Request) => import("@ever-zero/core/shadow").VisitorClassRef;
}

/** The assembled loop {@link bootShadowLoop} returns — the runtime config + the live loop handles. */
export interface BootedShadowLoop {
  /** The tenant the whole loop is scoped to. */
  readonly tenantId: string;
  /** The origin the proxy fronts (the live `reachable` flag the R4 fallback reads). */
  readonly originSite: OriginSite;
  /** The least-privilege capability grant the kernel enforces (R1, FR-015). */
  readonly capabilities: DeclaredCapabilities;
  /** The config handed to `createRuntime` as `config.shadow` — the LIVE `makeShadowHandle` seam. */
  readonly shadow: ShadowLoopConfig;
  /** The shared runtime store (corpus + parity + route catalog + last-good renders; NFR-002). */
  readonly storage: ShadowStorage;
  /** The off-hot-path observer the proxy fires into (already wired as the proxy's `observe` hook). */
  readonly observer: ReturnType<typeof createObserver>;
  /** The corpus→routes learner (Agent reached only via the injected provider — NFR-008). */
  readonly learner: ReturnType<typeof createLearner>;
  /** The deterministic owner-only shadow renderer (render path only via the injected engine — NFR-003). */
  readonly renderer: AssembledRenderer;
  /** The continuous parity scorer (appends a time-series; never scores a mutation — FR-013). */
  readonly scorer: AssembledScorer;
  /** The owner-driven cut-over controller + §35 binder + confirmed-facts writer (T045/FR-017). */
  readonly cutover: ShadowCutoverControllerExt;
}

/**
 * Assemble the shadow request loop end-to-end (T043). Constructs all eight building blocks from the
 * token-resolved dependencies, wires the proxy's off-hot-path observer + FR-004 upstream collector,
 * and returns the {@link ShadowLoopConfig} for `createRuntime` alongside the live loop handles. The
 * `renderCutover` arm renders a cut-over route through the SAME injected engine (deterministic; the
 * origin is retained as the runtime branch's fallback). Creds-free by default.
 */
export function bootShadowLoop(input: BootShadowLoopInput): BootedShadowLoop {
  const tenantId = input.tenantId && input.tenantId.length > 0 ? input.tenantId : "default";
  const driver: Storage = input.driver ?? createStorage({ driver: memoryDriver() });
  const bar: CutoverBar = input.bar ?? CUTOVER_BAR_DEFAULT;

  // R1 / FR-015: the least-privilege grant the kernel enforces — the network scoped to EXACTLY the
  // origin host, secrets by name only. Validates the origin is an absolute URL (throws loudly if not).
  const capabilities = declaredCapabilities({
    origin: input.origin,
    ...(input.secrets ? { secrets: input.secrets } : {}),
  });

  const originSite: OriginSite = {
    id: `origin:${new URL(input.origin).host}`,
    url: input.origin,
    tenantId,
    reachable: input.originReachable ?? true,
  };

  // The eight building blocks — ONE store over the shared driver (NFR-002), the gate BEFORE persist
  // (FR-015), the Agent only via the injected provider (NFR-008), the render only via the injected
  // engine (NFR-003).
  const storage = createShadowStorage({ tenantId, driver });
  const gate = createPrivacyGate({ tenantId });
  const observer = createObserver({ gate, storage, tenantId });
  const learner = createLearner({
    agent: input.agent,
    tenantId,
    ...(input.coldThreshold !== undefined ? { coldThreshold: input.coldThreshold } : {}),
  });
  const renderer = createShadowRenderer({ engine: input.engine, shadowDomain: input.shadowDomain, tenantId });
  const scorer = createParityScorer({ storage, tenantId });
  const baseCutover = createCutoverController({
    storage,
    tenantId,
    bar,
    ...(input.factsWriter ? { factsWriter: input.factsWriter } : {}),
    ...(input.author ? { author: input.author } : {}),
  });

  // The LIVE cut-over membership the proxy consults per request (a synchronous in-memory mirror of the
  // store's `state:"cutover"` routes). The proxy is byte-faithful on the hot path; a promotion made
  // through the controller updates this set so the runtime branch serves the route via Ever Zero on the next
  // request without an async store read on the hot path. Seeded from the catalog at boot.
  const cutoverSet = new Set<string>();
  async function refreshCutoverSet(): Promise<void> {
    const routes = await storage.getRoutes(tenantId);
    cutoverSet.clear();
    for (const r of routes) if (r.state === "cutover") cutoverSet.add(r.routePattern);
  }
  // Wrap promote/demote so the membership mirror stays current (additive — the returned controller is
  // still structurally a CutoverController + the §35 binder; only the two mutating verbs are decorated).
  const cutover: ShadowCutoverControllerExt = {
    ...baseCutover,
    isEligible: baseCutover.isEligible.bind(baseCutover),
    bindDataSource: baseCutover.bindDataSource.bind(baseCutover),
    onOriginUnavailable: baseCutover.onOriginUnavailable.bind(baseCutover),
    async promote(routePattern, by) {
      const result = await baseCutover.promote(routePattern, by);
      await refreshCutoverSet();
      return result;
    },
    async demote(routePattern) {
      await baseCutover.demote(routePattern);
      await refreshCutoverSet();
    },
  };

  // The proxy fronts the origin. It consults the live cut-over membership per request via
  // `cutoverSource`, so a promotion (which flips the shared store + this mirror) is served by Ever Zero on
  // the next request — the runtime branch reads `proxy.cutoverRoutes()` live (T042).
  const proxy = createProxyHandler({
    origin: originSite,
    cutoverSource: (): Iterable<string> => cutoverSet,
    observe: (obs: ObservationInput): void => {
      // best-effort, off the hot path — fire and forget (the proxy already isolates a throw).
      void observer.capture(obs);
    },
    ...(input.collectUpstream ? { collectUpstream: input.collectUpstream } : {}),
    ...(input.classify ? { classify: input.classify } : {}),
    // A cut-over route is served by Ever Zero through the SAME deterministic render path (origin retained as
    // fallback by the runtime branch). Render the learned route's stored render; fall back to a fresh
    // render when none is cached yet.
    renderCutover: async (routePattern: string, _req: Request): Promise<Response> => {
      const cached = await storage.getRender(tenantId, routePattern);
      if (cached) {
        return new Response(cached.output, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8", "x-ever-data-version": cached.dataVersion },
        });
      }
      const routes = await storage.getRoutes(tenantId);
      const route = routes.find((r) => r.routePattern === routePattern);
      if (!route) throw new Error(`@ever-zero/shadow: no learned route for cut-over "${routePattern}".`);
      const fresh = await renderer.render(route);
      return new Response(fresh.output, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8", "x-ever-data-version": fresh.dataVersion },
      });
    },
  });

  // Seed the cut-over mirror from the catalog (best-effort, off the hot path) so a route already
  // promoted in a shared durable store is served by Ever Zero from the first request. In-session promotions
  // keep it current via the wrapped `promote`/`demote` above.
  void refreshCutoverSet();

  const shadow: ShadowLoopConfig = {
    proxy,
    cutover,
    // The R4 origin-availability signal defaults to the origin's live `reachable` flag (the runtime
    // branch reads it per request). A deployment threads a live probe by mutating `originSite.reachable`
    // or by passing its own `isOriginAvailable` to `createRuntime`.
  };

  return {
    tenantId,
    originSite,
    capabilities,
    shadow,
    storage,
    observer,
    learner,
    renderer,
    scorer,
    cutover,
  };
}
