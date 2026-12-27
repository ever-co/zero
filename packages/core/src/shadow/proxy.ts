/**
 * @ever-zero/core · shadow/proxy.ts — the proxy/observe/render contracts (014-shadow-mode §24.6).
 *
 * `OriginSite` (the live site being adopted), `ShadowDomain` (owner-only preview), `ShadowRender`
 * (a deterministic Ever Zero render of a learned route), the `ReverseProxyFront` interface (the
 * transparent reverse proxy whose `handle()` returns the BYTE-FAITHFUL origin response for a
 * non-cut-over route — FR-002, AS-1, NFR-007), and the `Observer` interface (records the served
 * exchange OFF the hot path, after the privacy gate — FR-003, FR-004, R7).
 *
 * Web-standard `Request`/`Response` (h3 v2 substrate, Appendix L.1) — but core names NO server: the
 * Nitro/h3 wiring lives in the `@ever-zero/shadow` plugin (Constitution Principle 8).
 */

import type { VisitorClassRef, UpstreamCall, RequestResponsePair } from "./corpus.js";
import type { LearnedRoute } from "./learn.js";

// ---------------------------------------------------------------------------
// OriginSite / ShadowDomain / ShadowRender
// ---------------------------------------------------------------------------

/**
 * The live, externally-owned site being adopted; the ground truth for parity. Ever Zero cannot read its
 * source (§24.6). `url` MUST be an absolute http(s) URL; `tenantId` REQUIRED — all derived entities
 * inherit it and nothing may join across tenants.
 */
export interface OriginSite {
  id: string;
  /** Reachable origin base URL (e.g. https://shop.acme.example). */
  url: string;
  /** Isolation boundary; learning never crosses tenants (FR-015). */
  tenantId: string;
  /** Last health probe result (informs the R4 origin-down fallback). */
  reachable: boolean;
}

/**
 * The private, owner-only domain where shadow renders are previewed; NOT reachable by ordinary
 * visitors (spec Key Entities; §71.3). `ownerOnly: true` is a LITERAL invariant (NFR-005).
 */
export interface ShadowDomain {
  /** e.g. https://shop-shadow.ever.internal. */
  url: string;
  ownerOnly: true;
}

/**
 * An Ever Zero-rendered version of a learned route, published only on the owner-only shadow domain
 * (FR-009). Produced through the standard DETERMINISTIC render path so the same
 * `(intent, dataVersion, seed)` yields byte-identical output (NFR-003); parity then compares stable
 * output against the origin.
 */
export interface ShadowRender {
  routePattern: string;
  tenantId: string;
  /** Deterministic projection output (json-render IR → HTML/MD/JSON); NFR-003. */
  output: string;
  intent: string;
  dataVersion: string;
  /** (intent, dataVersion, seed) ⇒ reproducible (Principle 3). */
  seed: string;
}

// ---------------------------------------------------------------------------
// ReverseProxyFront (FR-002, AS-1, NFR-007)
// ---------------------------------------------------------------------------

/**
 * The transparent reverse-proxy front. Built on Nitro/h3 (fixed substrate, Appendix L.1).
 *
 * For a route NOT cut over, the visitor MUST receive the BYTE-FAITHFUL origin response (AS-1);
 * observation happens OFF the hot path (R7), so capture never alters or delays the served response.
 * For a cut-over route, the front serves the Ever Zero render with the origin retained as fallback.
 */
export interface ReverseProxyFront {
  readonly origin: OriginSite;
  /** Handle one incoming request (web-standard Request/Response, h3 v2 — Appendix L.1). */
  handle(req: Request): Promise<Response>;
  /** Route patterns currently served by Ever Zero instead of proxied (state === "cutover"). */
  cutoverRoutes(): ReadonlySet<string>;
}

// ---------------------------------------------------------------------------
// Observer (FR-003, FR-004, R7)
// ---------------------------------------------------------------------------

/**
 * Records the pair + upstream calls AFTER the response is served (best-effort, off the hot path).
 * `capture()` MUST run the PrivacyGate before persisting (FR-015) — it never persists a raw,
 * un-stripped pair.
 */
export interface Observer {
  capture(input: {
    req: Request;
    res: Response;
    upstream: UpstreamCall[];
    visitorClass: VisitorClassRef;
  }): Promise<void>;
}

// ---------------------------------------------------------------------------
// ShadowRenderer (FR-009, NFR-003)
// ---------------------------------------------------------------------------

/**
 * Renders a learned route on the owner-only shadow domain via the deterministic render path
 * (json-render IR + constrained kit; NFR-003). Owner-only (NFR-005) — the implementation also
 * exposes an access guard so an ordinary-visitor request to the shadow domain is denied (FR-009).
 */
export interface ShadowRenderer {
  render(route: LearnedRoute): Promise<ShadowRender>;
  /** True only for an owner request to the shadow domain; ordinary visitors are denied (FR-009). */
  isVisitorAllowed(req: Request): boolean;
}

/** A best-effort capture input handed to the off-hot-path observer seam (R7). */
export type ObservationInput = Parameters<Observer["capture"]>[0];

/** Re-exported for the plugin: the pair shape pre-`piiStripped` the privacy gate consumes. */
export type UnstrippedPair = Omit<RequestResponsePair, "piiStripped">;
