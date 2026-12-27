/**
 * @ever-zero/shadow · proxy-handler.ts — the transparent reverse proxy (014-shadow-mode; T034).
 *
 * Implements the core `ReverseProxyFront`. For a route NOT cut over, `handle(req)` streams the
 * BYTE-FAITHFUL origin response straight back to the visitor (FR-002, AS-1, NFR-007): the request is
 * re-pointed at the origin base URL and the origin `Response` (status + headers + body bytes) is
 * returned UNCHANGED. For a cut-over route, it serves the Ever Zero render (injected `renderCutover`), with
 * the origin retained as fallback.
 *
 * Observation is OFF the hot path (R7): after the faithful response is in hand the handler invokes the
 * best-effort `observe` hook in a way that can NEVER alter or delay (or, if it throws, corrupt) the
 * served response. The response body is `tee`'d so both the visitor stream and the observer get the
 * bytes without one blocking the other. When a `collectUpstream` hook is supplied, the upstream API
 * calls the exchange fanned out to (SPA XHR/fetch, headless back-end) are captured off the hot path
 * and threaded into the observation so they associate with the request they served (FR-004) — the
 * endpoint→route call graph the learner infers `candidateTools` from (FR-008). Absent the hook, no
 * upstream is observed (the byte-faithful proxy alone cannot see an SPA's own XHRs).
 *
 * Built on web-standard `fetch`/`Request`/`Response` (the h3 v2 substrate, Appendix L.1); the Nitro/h3
 * route wiring that mounts this lives at the runtime seam (T042, deferred).
 */

import type {
  ReverseProxyFront,
  OriginSite,
  ObservationInput,
  VisitorClassRef,
  UpstreamCall,
} from "@ever-zero/core/shadow";

export interface ProxyHandlerOptions {
  /** The live origin the proxy fronts. */
  readonly origin: OriginSite;
  /** Route patterns currently served by Ever Zero instead of proxied (state === "cutover"). A STATIC seed
   *  set — a promotion made through the cut-over controller (which flips storage) is NOT reflected here
   *  unless {@link ProxyHandlerOptions.cutoverSource} is also supplied (the live link). */
  readonly cutoverRoutes?: Iterable<string>;
  /**
   * A LIVE source of the current cut-over membership (state === "cutover"). When supplied, `handle` +
   * `cutoverRoutes()` consult it PER CALL, so a route promoted through the cut-over controller (which
   * flips the shared store) is served by Ever Zero on the very next request — WITHOUT re-wiring the proxy.
   * The boot seam wires this to read the route catalog from the shared `ShadowStorage` (T043). Returns
   * synchronously (the membership is a small in-memory set the boot seam refreshes off the hot path).
   * DEFAULT = absent ⇒ only the static {@link ProxyHandlerOptions.cutoverRoutes} seed is consulted.
   */
  readonly cutoverSource?: () => Iterable<string>;
  /**
   * Best-effort, OFF-hot-path capture hook (R7). Invoked AFTER the faithful response is built; any
   * throw/rejection is swallowed so it can never reach the visitor. The `res` it receives is a CLONE,
   * so reading it never drains the body served to the visitor.
   */
  readonly observe?: (input: ObservationInput) => void;
  /**
   * Collect the upstream API calls (SPA XHR/fetch or headless back-end origin calls) the proxied
   * exchange fanned out to, so the observer can ASSOCIATE them with the request they served (FR-004,
   * the endpoint→route call graph the learner infers `candidateTools` from — FR-008). Invoked with the
   * incoming request + the (clone of the) origin response AFTER the faithful response is built; runs
   * OFF the hot path (its result feeds `observe`, never the served body). DEFAULT = none observed
   * (an empty set) — the byte-faithful proxy alone cannot see an SPA's own XHRs, so a deployment
   * injects the collector that surfaces them (e.g. from an origin proxy log / a headless capture). Any
   * throw is swallowed so a capture failure never degrades the visitor's response (NFR-007). The `id`
   * / `tenantId` / `servesRequestId` are stamped by the observer; a returned call may omit them.
   */
  readonly collectUpstream?: (
    req: Request,
    res: Response,
  ) => readonly UpstreamCall[] | Promise<readonly UpstreamCall[]>;
  /** Classifies a request's visitor class for the observation (defaults to an anonymous bucket). */
  readonly classify?: (req: Request) => VisitorClassRef;
  /** Serves a cut-over route from Ever Zero (origin retained as fallback). Required only if cutoverRoutes. */
  readonly renderCutover?: (routePattern: string, req: Request) => Promise<Response> | Response;
}

/** Map an incoming proxy Request onto the origin base URL, preserving path + query exactly. */
function toOriginUrl(originBase: string, reqUrl: string): string {
  const incoming = new URL(reqUrl);
  const base = new URL(originBase);
  // Preserve the path + query verbatim; swap only the authority (host:port) to the origin's.
  base.pathname = incoming.pathname;
  base.search = incoming.search;
  return base.toString();
}

/** The route "pattern" key used to test cut-over membership — the pathname (params are matched
 *  loosely by the controller; the proxy keys on the literal path here). */
function pathOf(reqUrl: string): string {
  return new URL(reqUrl).pathname;
}

let upstreamSeq = 0;
/**
 * Fill in the `id` + `tenantId` a `collectUpstream` result may omit (the observer stamps
 * `servesRequestId` — the collector cannot know the not-yet-generated pair id). Every returned call
 * gets a stable local id if it lacks one and is re-stamped to the proxy's tenant, so the observer can
 * persist + associate it (FR-004/FR-015) without the collector needing to know internal ids.
 */
function normalizeUpstream(
  calls: readonly UpstreamCall[],
  tenantId?: string,
): UpstreamCall[] {
  return calls.map((c) => {
    upstreamSeq += 1;
    const id = c.id && c.id.length > 0 ? c.id : `up_${Date.now().toString(36)}_${upstreamSeq}`;
    return { ...c, id, tenantId: tenantId ?? c.tenantId };
  });
}

export function createProxyHandler(opts: ProxyHandlerOptions): ReverseProxyFront {
  const seed = new Set<string>(opts.cutoverRoutes ?? []);
  /** The live cut-over membership: the static seed UNION the live source (when wired), computed per
   *  call so a promotion reflects on the next request. Absent a source, it is just the static seed. */
  function currentCutover(): Set<string> {
    if (!opts.cutoverSource) return seed;
    const live = new Set<string>(seed);
    for (const r of opts.cutoverSource()) live.add(r);
    return live;
  }
  const classify =
    opts.classify ??
    ((_req: Request): VisitorClassRef => ({ id: "anonymous", authenticated: false, tenantId: opts.origin.tenantId }));

  /** Fire the off-hot-path observer without ever letting it touch the served response (R7). */
  function observeSafely(input: ObservationInput): void {
    if (!opts.observe) return;
    try {
      // Best-effort + fire-and-forget. If `observe` returns/throws synchronously we isolate it; if it
      // schedules async work, that runs on its own and is never awaited on the hot path.
      opts.observe(input);
    } catch {
      // Swallow — a capture failure must NEVER degrade the visitor's response (NFR-007).
    }
  }

  return {
    origin: opts.origin,

    cutoverRoutes(): ReadonlySet<string> {
      return currentCutover();
    },

    async handle(req: Request): Promise<Response> {
      const path = pathOf(req.url);

      // --- cut-over route: serve Ever Zero, origin retained as fallback (FR-011/FR-012) ---
      if (currentCutover().has(path) && opts.renderCutover) {
        try {
          return await opts.renderCutover(path, req);
        } catch {
          // Ever Zero render failed → fall through to the origin (the retained fallback).
        }
      }

      // --- non-cut-over route: byte-faithful origin pass-through (FR-002/AS-1) ---
      const originUrl = toOriginUrl(opts.origin.url, req.url);
      // Forward the method + headers + body so the origin sees the same request shape. A GET/HEAD
      // carries no body; for other methods include the body bytes (omit the field entirely otherwise,
      // never pass `undefined` — exactOptionalPropertyTypes).
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const init: RequestInit = {
        method: req.method,
        headers: req.headers,
        redirect: "manual",
        ...(hasBody ? { body: await req.clone().arrayBuffer() } : {}),
      };
      const originRes = await fetch(originUrl, init);

      // Read the body bytes ONCE, then hand identical copies to the visitor and the observer — so the
      // served response is byte-identical to the origin AND the observer never drains the live stream.
      const bodyBytes = new Uint8Array(await originRes.arrayBuffer());
      const served = new Response(bodyBytes, {
        status: originRes.status,
        statusText: originRes.statusText,
        headers: originRes.headers,
      });

      // Observation is best-effort + off the hot path: build it from a CLONE so it cannot disturb the
      // served body, and never await it (R7). A throw inside is swallowed by observeSafely.
      const observed = new Response(bodyBytes, {
        status: originRes.status,
        statusText: originRes.statusText,
        headers: originRes.headers,
      });
      // Collect the upstream API calls this exchange fanned out to (FR-004) so the observer can
      // associate them with the request they served (the observer stamps `servesRequestId`). The
      // collector runs OFF the hot path from a CLONE and is best-effort — a throw/rejection is
      // swallowed and degrades to an empty set (never the served response). DEFAULT = none observed.
      void (async (): Promise<void> => {
        let upstream: UpstreamCall[] = [];
        if (opts.collectUpstream) {
          try {
            const forCollector = new Response(bodyBytes, {
              status: originRes.status,
              statusText: originRes.statusText,
              headers: originRes.headers,
            });
            upstream = normalizeUpstream(await opts.collectUpstream(req, forCollector), opts.origin.tenantId);
          } catch {
            upstream = []; // a collector failure must NEVER degrade the visitor's response (NFR-007)
          }
        }
        observeSafely({ req, res: observed, upstream, visitorClass: classify(req) });
      })();

      return served;
    },
  };
}
