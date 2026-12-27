/**
 * @ever-zero/runtime · shadow/branch.ts — the shadow-aware request branch (014-shadow-mode; T042).
 *
 * §24.6 / FR-002 / FR-011 / FR-012 / R4 / R7 / NFR-008. When a deployment selects the `shadow` plugin
 * (token `shadow`, ever.yml), `createRuntime` is handed the booted plugin's `ReverseProxyFront` +
 * `CutoverController` and wraps the fixed-pipeline conductor with THIS branch so a served request is
 * routed three ways:
 *
 *   1. a PROMOTED (`cutover`) route → served by Ever Zero (the runtime's own `handle` — the full
 *      route→ground→constrain→project pipeline), origin retained as fallback (FR-011/FR-012);
 *   2. a NON-cut-over route → falls through to the origin proxy (`ReverseProxyFront.handle`, the
 *      BYTE-FAITHFUL pass-through, FR-002/AS-1/NFR-007/R7);
 *   3. a cut-over route whose ORIGIN is unreachable → `CutoverController.onOriginUnavailable`, the R4
 *      last-good-render fallback (the route stays answerable at the same URL, NFR-006).
 *
 * STRICTLY ADDITIVE + OPT-IN (the constitutional invariant for this foundational package): the branch
 * is constructed ONLY when `config.shadow` is set. With NO shadow config the runtime returns the bare
 * conductor `handle` UNCHANGED — the request path is byte-identical to before (every existing runtime
 * test still passes). The branch NEVER imports `@ever-zero/shadow` or a vendor: the proxy + controller are
 * token-resolved by the caller (the kernel boot) and threaded in as the structural shapes below
 * (NFR-008 — token-resolved, NO direct vendor import; Constitution Principle 8).
 */

// ---------------------------------------------------------------------------
// Token-resolved structural shapes (mirror @ever-zero/core/shadow; NO vendor import).
// ---------------------------------------------------------------------------

/**
 * The byte-faithful reverse-proxy front the `shadow` plugin provides (the structural shape of
 * `@ever-zero/core/shadow`'s `ReverseProxyFront`; we do NOT import it — the runtime stays vendor-free,
 * NFR-008). `handle` serves a non-cut-over route as the byte-identical origin response; `cutoverRoutes`
 * is the live set of patterns served by Ever Zero instead of proxied; `origin.reachable` is the last health
 * probe (informs the R4 origin-down fallback).
 */
export interface ShadowProxyFront {
  /** The live origin the proxy fronts. `reachable` is the last health probe (R4 input). */
  readonly origin: { readonly url: string; readonly reachable: boolean; readonly tenantId?: string };
  /** Byte-faithful origin pass-through for a non-cut-over route (FR-002/AS-1). */
  handle(req: Request): Promise<Response>;
  /** Route patterns currently served by Ever Zero instead of proxied (state === "cutover"). */
  cutoverRoutes(): ReadonlySet<string>;
}

/**
 * The cut-over controller the `shadow` plugin provides (the structural shape of `@ever-zero/core/shadow`'s
 * `CutoverController`; only `onOriginUnavailable` is reached on the request path — the eligibility /
 * promote / demote surface is driven by the `0 shadow` CLI, not the hot path).
 */
export interface ShadowCutoverController {
  /** The R4 last-good-render fallback when a cut-over route's origin is itself unreachable. */
  onOriginUnavailable(routePattern: string): Promise<Response>;
}

/**
 * The shadow wiring `createRuntime` consumes (`config.shadow`). The `proxy` + `cutover` are
 * TOKEN-RESOLVED from the booted `@ever-zero/shadow` plugin and threaded in by the caller — the runtime
 * never names the vendor (NFR-008). All other fields are optional opt-in tuning with safe defaults.
 */
export interface ShadowRuntimeConfig {
  /** The token-resolved reverse-proxy front (the byte-faithful pass-through + cut-over route set). */
  readonly proxy: ShadowProxyFront;
  /** The token-resolved cut-over controller (the R4 origin-down fallback). */
  readonly cutover: ShadowCutoverController;
  /**
   * Whether the origin is currently reachable for a cut-over route (informs the R4 fallback, FR-012).
   * DEFAULT = read `proxy.origin.reachable` (the plugin's last health probe). Override to wire a live
   * probe / a per-request signal. A cut-over route whose origin this reports unreachable is served the
   * `onOriginUnavailable` last-good render instead of the live Ever Zero render (R4).
   */
  readonly isOriginAvailable?: (req: Request) => boolean | Promise<boolean>;
  /**
   * Extract the cut-over membership KEY from a request (matched against `proxy.cutoverRoutes()`).
   * DEFAULT = the URL pathname (the same key the proxy handler keys cut-over on). Override to match a
   * parameterized pattern (e.g. `/product/:id`) against a concrete path.
   */
  readonly routeKey?: (req: Request) => string;
}

/** The bare conductor handle the shadow branch wraps (the runtime's own fixed-pipeline `handle`). */
export type RuntimeHandle = (req: Request) => Promise<Response>;

/** Provenance header: which arm of the shadow branch served this response (additive, diagnostic). */
export const SHADOW_SERVED_BY_HEADER = "x-ever-shadow";
/** The arm values stamped on `x-ever-shadow` (cutover = Ever Zero-served; proxy = origin pass-through). */
export const SHADOW_ARM = {
  cutover: "cutover",
  proxy: "proxy",
  originDown: "origin-unavailable",
} as const;

/** Default cut-over membership key: the request URL pathname (matches the proxy handler). */
function defaultRouteKey(req: Request): string {
  try {
    return new URL(req.url).pathname;
  } catch {
    return req.url;
  }
}

/**
 * Wrap the bare conductor `handle` with the shadow-aware branch (T042). Returns a NEW handle that
 * routes each request through the three arms above. The wrapped handle is returned ONLY when a
 * `config.shadow` was supplied; `createRuntime` calls the bare conductor directly otherwise, so the
 * non-shadow path is byte-identical (this function is never reached without a shadow config).
 *
 * The `everHandle` is the runtime's own fixed-pipeline conductor — passing it here is what makes
 * "a cut-over route is served by Ever Zero" literally true (the SAME machinery as any other request, no
 * second renderer). The origin proxy + the R4 controller are the token-resolved plugin objects.
 */
export function makeShadowHandle(everHandle: RuntimeHandle, shadow: ShadowRuntimeConfig): RuntimeHandle {
  const { proxy, cutover } = shadow;
  const routeKey = shadow.routeKey ?? defaultRouteKey;
  // DEFAULT origin-availability: the plugin's last health probe (`OriginSite.reachable`). Read it
  // per request (it is a live flag the observer/proxy update) so a probe that flips to `false`
  // engages the R4 fallback without re-wiring. An override takes precedence.
  const isOriginAvailable =
    shadow.isOriginAvailable ?? ((_req: Request): boolean => proxy.origin.reachable);

  return async function shadowHandle(req: Request): Promise<Response> {
    const key = routeKey(req);
    const isCutover = proxy.cutoverRoutes().has(key);

    // --- ARM 2: a non-cut-over route falls through to the byte-faithful origin proxy (FR-002/AS-1).
    //     The proxy owns the hot path here; observation is off it (R7). We do NOT touch the body, so
    //     the served response stays byte-identical to the origin. ---
    if (!isCutover) {
      const res = await proxy.handle(req);
      return stamp(res, SHADOW_ARM.proxy);
    }

    // --- ARM 3 (checked first for a cut-over route): the R4 origin-down fallback. When the cut-over
    //     route's origin is unreachable, serve the LAST-GOOD render with provenance rather than risk a
    //     hard failure (the route stays addressable at the same URL, NFR-006). This is the chosen
    //     R4 default the controller owns; the runtime only routes to it. ---
    let originUp: boolean;
    try {
      originUp = await isOriginAvailable(req);
    } catch {
      // A failing probe is treated as "origin down" — fail safe to the last-good render (R4).
      originUp = false;
    }
    if (!originUp) {
      const fallback = await cutover.onOriginUnavailable(key);
      return stamp(fallback, SHADOW_ARM.originDown);
    }

    // --- ARM 1: a promoted (cut-over) route is served by Ever Zero — the runtime's OWN fixed pipeline
    //     (route→ground→constrain→project + tiers/cache), origin retained as fallback (FR-011/FR-012).
    //     If the Ever Zero render itself fails, fall back to the R4 last-good render rather than a 5xx — the
    //     origin is the retained fallback but Ever Zero serving it here, so last-good is the safe floor. ---
    try {
      const res = await everHandle(req);
      return stamp(res, SHADOW_ARM.cutover);
    } catch {
      // The Ever Zero render threw for a cut-over route — degrade to the R4 last-good render (never a raw
      // 5xx leak; the route stays answerable, NFR-006). If even that has no cached render the
      // controller returns a graceful 503 (its own floor), still not a hard crash.
      const fallback = await cutover.onOriginUnavailable(key);
      return stamp(fallback, SHADOW_ARM.originDown);
    }
  };
}

/**
 * Stamp the shadow-arm provenance header on a response WITHOUT disturbing its body or status. Returns a
 * new `Response` sharing the original body stream (the body is not read/cloned, so a byte-faithful
 * proxy pass-through stays byte-identical). Idempotent: never overwrites an arm already stamped.
 */
function stamp(res: Response, arm: string): Response {
  if (res.headers.get(SHADOW_SERVED_BY_HEADER)) return res;
  const headers = new Headers(res.headers);
  headers.set(SHADOW_SERVED_BY_HEADER, arm);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
