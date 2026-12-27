/**
 * Contract: ui-json-api
 * Feature: 048-ui-surface-contributions (@ever-zero/plugin-ui surface contributions)
 *
 * The platform-consumable, versioned JSON HTTP surface for the dashboard, plus the injectable
 * AUTHORIZATION seam a multi-tenant host needs. Today `@ever-zero/plugin-ui`'s server returns ONLY
 * `text/html` — the `RenderedView` IR is reachable only as an embedded `<script id="__ever_view">`
 * tag, so a platform must scrape HTML; there is no `/api/*` path, no API
 * version, and the per-request auth is a single session capability with no per-tenant mapping
 * (GAP 1/3/4). This contract introduces all of that, ADDITIVELY:
 * `DispatchResult` already supports any `contentType` (serve.ts:65), so the JSON branch is a new
 * `dispatch` arm BEFORE the HTML fallback, after the existing `access.verify`.
 *
 * Three seams are defined here:
 *   1. `UI_API_PREFIX = '/_ever/api/v1/'` — a reserved, versioned path prefix (mirroring the existing
 *      `CLIENT_ASSET_PREFIX = '/_ever/'`, static-assets.ts:18). The new `dispatch` branch JSON-
 *      serialises the SAME `view(route)` output the HTML path uses (so JSON and HTML stay
 *      byte-equivalent in DATA), wrapped in an `ApiEnvelope`.
 *   2. `parseRenderedView` — a validator the platform imports to validate inbound JSON (NONE exists
 *      today). Re-exported, with `RenderedView` + the page-registry types, from a
 *      new `'./api'` package subpath (precedent: the existing `'./react'` export),
 *      so the SaaS imports the contract instead of scraping HTML — closing the local-UI ↔ platform
 *      parity loop with ONE shared IR (the platform does NOT import `@ever-zero/plugin-ui` at all today —
 *       — this is the seam that enables closing that gap).
 *   3. `AuthorizationPort` — an INJECTABLE `ServeOptions` field (additive, like the existing
 *      `accessPort` / `consoleCommand`, serve.ts:119/134) so a multi-tenant host maps its own
 *      identity → which projects/pages a request may see, WITHOUT forking `serve()`. The default
 *      port allows everything (preserves today's single-session-token behaviour).
 *
 * Grounding: design §67/§71.5 (one Ever Zero app, bi-modal), Constitution Principle 7 (one source, every
 * audience — the JSON view is the agent/host projection of the same definition), Principle 8
 * (swappable behind a typed interface — the authorization seam), Principle 9 (least privilege).
 * Realizes spec 048 FR-020..FR-031, NFR-005..NFR-008.
 *
 * Self-contained + vendorable: imports nothing from docs/specs, no vendor types. `RenderedView` /
 * `DashboardNode` are re-stated minimally here (the package's `render-dashboard.ts` / `catalog.ts`
 * remain the source of truth) so the platform can depend on this file alone.
 */

import type { DashboardNode, RenderedView, RenderTier } from './ui-surface.js';

export type { DashboardNode, RenderedView, RenderTier };

// ─────────────────────────────────────────────────────────────────────────────
// 1. The reserved, versioned API prefix + the response envelope + endpoint shapes.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The reserved JSON API path prefix. MUST be `'/_ever/api/v1/'` — under the same `/_ever/` namespace
 * the client-asset prefix already reserves, with an explicit `v1` version segment so the contract can
 * evolve to `/v2/` without breaking `v1` callers. The `dispatch` JSON branch matches
 * `pathname.startsWith(UI_API_PREFIX)` BEFORE the HTML fallback and AFTER `access.verify`.
 */
export const UI_API_PREFIX = '/_ever/api/v1/' as const;

/** The API version string carried in every envelope. Bumped only on a breaking wire change. */
export const UI_API_VERSION = 'v1' as const;

/**
 * The uniform JSON response envelope. Every JSON endpoint returns this shape so a consumer can
 * branch on `apiVersion` + `kitVersion` (the catalog/IR version, `CATALOG.version`) before reading
 * `data`. MUST be emitted with `contentType: 'application/json; charset=utf-8'`.
 */
export interface ApiEnvelope<T> {
  /** The API contract version — MUST equal {@link UI_API_VERSION}. */
  readonly apiVersion: 'v1';
  /** The render-kit / IR catalog version (`CATALOG.version`) the `data` was produced against. */
  readonly kitVersion: string;
  /** The endpoint payload. */
  readonly data: T;
}

/**
 * `GET {UI_API_PREFIX}pages` → metadata for every registered {@link DashboardPage}, for building nav
 * + a route map without fetching each view. Pure derivation of the page registry; tier `'cached'`.
 * MUST list built-in AND contributed pages in registry order.
 */
export interface PagesResponse {
  readonly pages: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    /** A serialisable route descriptor: the exact string, or `{ pattern: <source> }` for a RegExp. */
    readonly route: string | { readonly pattern: string };
    readonly tier: RenderTier;
    readonly nav?: { readonly group: string; readonly label: string; readonly order?: number };
    /** The plugin that contributed the page, or `'@ever-zero/plugin-ui'` for a built-in. */
    readonly plugin: string;
  }>;
}

/**
 * `GET {UI_API_PREFIX}view?route=<r>` → the {@link RenderedView} for a route — the JSON twin of the
 * HTML the browser gets, produced by the SAME internal `view(route)` (so they never drift). When
 * `route` matches no page the endpoint MUST behave per the unknown-route policy (see I4 + the FR-026
 * clarification): the shipped default is a typed `404` envelope, NOT a silent fall-through to the
 * project list.
 */
export type ViewResponse = RenderedView;

/**
 * `GET {UI_API_PREFIX}surfaces` → the capability list a host uses to discover what this dashboard
 * instance can show: the API version, the kit version, the registered page ids, and the node kinds
 * the catalog supports (so a host can feature-detect the additive `nav`/`table`/`key-value`/
 * `log-stream`/`metric` kinds). Pure, cached.
 */
export interface SurfacesResponse {
  readonly apiVersion: 'v1';
  readonly kitVersion: string;
  /** Registered page ids (built-in + contributed), in registry order. */
  readonly pageIds: readonly string[];
  /** The node kinds the running catalog supports (`CATALOG.nodes`). */
  readonly nodeKinds: readonly string[];
  /** The names of plugins that contributed pages (for an admin/debug view). */
  readonly contributors: readonly string[];
}

/** The three JSON endpoints' path suffixes (appended to {@link UI_API_PREFIX}). */
export const UI_API_ENDPOINTS = {
  pages: 'pages',
  view: 'view',
  surfaces: 'surfaces',
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// 2. parseRenderedView — the inbound validator the platform imports (vendorable).
// ─────────────────────────────────────────────────────────────────────────────

/** A Standard-Schema-style parse result (mirrors the package's hand-rolled `ParseResult`). */
export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: ReadonlyArray<{ readonly path: string; readonly message: string }> };

/**
 * Validate UNTRUSTED inbound JSON as a {@link RenderedView}. The platform calls this on the body it
 * fetched from `…/view?route=…` (or received over its own transport) BEFORE lowering it to React, so
 * a malformed/forged payload is rejected, not rendered (Principle 5 — never present an ungrounded
 * claim; never trust unvalidated input). MUST:
 *   - reject a non-object, a missing/empty `route`/`title`, a `tier` outside `'cached'|'live'`;
 *   - reject any node whose `kind` is not a known catalog kind (including the additive five);
 *   - reject a node that fails its kind's structural shape (e.g. a `table` without `columns`);
 *   - reject ANY node with `kind === 'iframe'` (Principle 6 — fail closed, never lower it).
 * It MUST NOT execute, fetch, or mutate anything — pure validation.
 *
 * [NEEDS CLARIFICATION — FR-029]: whether `parseRenderedView` rejects (fail-closed) or drops-with-
 * warning an UNKNOWN-but-non-iframe node kind (forward-compat with a newer catalog). Shipped MVP
 * default: REJECT (fail closed), with the `issues` carrying the offending kind so a host can choose
 * to relax; routed to Governance.
 */
export declare function parseRenderedView(input: unknown): ParseResult<RenderedView>;

/**
 * Serialise a {@link RenderedView} into an {@link ApiEnvelope}. The dual of {@link parseRenderedView};
 * the server uses it for the `…/view` body. Pure + deterministic (JSON-safe IR in, envelope out).
 */
export declare function serializeView(view: RenderedView, kitVersion: string): ApiEnvelope<ViewResponse>;

/**
 * The shape the new `'./api'` package subpath re-exports (precedent: the existing `'./react'` export).
 * Documents the platform-facing surface: the IR types, the validator/serialiser, and the page-
 * registry types — so the SaaS imports the contract, not scraped HTML. (This is a documentation
 * interface; the package's `src/api/index.ts` provides the concrete re-exports.)
 */
export interface UiApiModule {
  readonly UI_API_PREFIX: typeof UI_API_PREFIX;
  readonly UI_API_VERSION: typeof UI_API_VERSION;
  parseRenderedView: typeof parseRenderedView;
  serializeView: typeof serializeView;
  // Re-exported types (compile-time only): RenderedView, DashboardNode, DashboardPage,
  // DashboardPageRegistry, ApiEnvelope, PagesResponse, ViewResponse, SurfacesResponse.
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. AuthorizationPort — the injectable multi-tenant identity → scope seam.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * What a request is allowed to see, after the host's identity maps to a scope. A `null` scope (from
 * {@link AuthorizationPort.authorize}) means DENY (fail closed — NFR-006). A scope with
 * `allowAllProjects`/`allowAllPages` true is the single-tenant local default (allow everything).
 */
export interface ViewerScope {
  /** Allowed project ids; ignored when `allowAllProjects` is true. */
  readonly projectIds?: readonly string[];
  /** When true, every project is visible (the local single-session default). */
  readonly allowAllProjects?: boolean;
  /** Allowed page ids; ignored when `allowAllPages` is true. */
  readonly pageIds?: readonly string[];
  /** When true, every registered page is visible (the local default). */
  readonly allowAllPages?: boolean;
  /** Optional opaque viewer id for diagnostics/audit (never a secret). */
  readonly viewer?: string;
}

/**
 * The minimal request shape the authorization port inspects. Intentionally transport-agnostic (a
 * `node:http` request, a Nitro event, or a platform-synthesised request all satisfy it) so the seam
 * does not couple to a server binding. The host reads its own identity from `headers`/`cookies`.
 */
export interface AuthorizationRequest {
  /** The request path (already including any query). */
  readonly url: string;
  /** The HTTP method (today's server ignores method — but the seam exposes it). */
  readonly method?: string;
  /** Request headers (lower-cased keys), e.g. an `authorization` bearer or a platform session header. */
  readonly headers: Readonly<Record<string, string | undefined>>;
}

/**
 * The injectable authorization seam (additive `ServeOptions.authorizationPort`). An authenticated,
 * multi-tenant host supplies a port that maps ITS identity → a {@link
 * ViewerScope}; the dashboard then filters pages/projects to that scope WITHOUT the host forking
 * `serve()`. Analogous to the existing `RepoAccessPort`.
 *
 * The DEFAULT port (when none is injected) returns a scope with `allowAllProjects`/`allowAllPages`
 * true for any request that already passed the session-token gate — preserving today's behaviour
 * exactly (single session token = sees everything). Providers end in `Port` is the seam convention
 * here (an injectable capability, not a single-winner `*Ref`).
 *
 * [NEEDS CLARIFICATION — FR-031]: the authorize() FAILURE mode (a port that throws, vs returns
 * null). Shipped MVP default: a thrown port error is treated as DENY (fail closed, 403) — never as
 * allow; routed to Governance for whether a 5xx surfaces instead.
 */
export interface AuthorizationPort {
  /**
   * Map a request to its allowed scope, or `null` to DENY. MAY be async (a network identity check).
   * MUST be side-effect-free w.r.t. the dashboard state. A rejected promise MUST be treated as DENY
   * (fail closed) by the caller.
   */
  authorize(req: AuthorizationRequest): ViewerScope | null | Promise<ViewerScope | null>;
}

/**
 * The default allow-all authorization port (the local single-tenant behaviour). Exposed so a host can
 * compose/wrap it. Returns `{ allowAllProjects: true, allowAllPages: true }` for every request.
 */
export declare const allowAllAuthorizationPort: AuthorizationPort;

/**
 * The additive `ServeOptions` field this contract introduces (documented here; the field lives on the
 * package's `ServeOptions` in `serve.ts`). Optional — absent ⇒ {@link allowAllAuthorizationPort}.
 */
export interface AuthorizationServeOption {
  readonly authorizationPort?: AuthorizationPort;
}

// ─────────────────────────────────────────────────────────────────────────────
// CORS (cross-origin platform consumption) — declared, default-closed.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Optional CORS configuration for cross-origin consumption of the JSON API by the platform. The
 * server today writes no CORS headers. DEFAULT is CORS-OFF (no `Access-Control-*`
 * headers — same-origin only), preserving the loopback-only posture. A host that consumes the API
 * cross-origin opts in with an explicit allowlist.
 *
 * [NEEDS CLARIFICATION — FR-030]: the cross-origin policy for platform consumption. Shipped MVP
 * default: CORS OFF (the platform consumes the IR in-process via the `'./api'` import or mounts the
 * dispatcher inside its own server — rather than a browser cross-origin fetch);
 * an explicit `corsOrigins` allowlist is the opt-in seam. Routed to Governance.
 */
export interface ApiCorsConfig {
  /** Exact allowed origins (never `'*'` when credentials are involved). Empty/absent ⇒ CORS off. */
  readonly origins?: readonly string[];
}

/** The additive `ServeOptions` field for CORS (absent ⇒ same-origin only). */
export interface CorsServeOption {
  readonly cors?: ApiCorsConfig;
}

// INVARIANTS (covered by contract tests):
// I1. ADDITIVE-DISPATCH — the JSON branch is a NEW `dispatch` arm matched by `UI_API_PREFIX` BEFORE
//     the HTML fallback and AFTER `access.verify`; `DispatchResult` is unchanged (it already carries
//     any `contentType`), and every non-API path renders exactly the HTML it does today (FR-020,
//     NFR-002).
// I2. DATA-EQUIVALENCE — `…/view?route=r` serialises the SAME `view(r)` the HTML path renders, so the
//     JSON `data.nodes` and the HTML's embedded `__ever_view` IR are byte-equal in data (FR-021).
// I3. VERSION-STAMPED — every JSON response is an `ApiEnvelope` with `apiVersion: 'v1'` + the live
//     `kitVersion`; a consumer can reject a mismatched version before reading `data` (FR-022).
// I4. UNKNOWN-ROUTE — `…/view?route=<unmatched>` returns a typed 404 envelope (shipped default), NOT
//     a silent fall-through to the project list; the policy is behind a seam (FR-026 clarification).
// I5. SESSION-GATE-PRESERVED — the JSON endpoints sit BEHIND the existing per-session token gate
//     (`access.verify`); an unauthenticated request gets 401 on the API exactly as on HTML (FR-023).
// I6. ROUNDTRIP — `parseRenderedView(serializeView(v, kv).data)` yields `{ ok: true, value }` deep-
//     equal to `v` for every view the built-in + contributed pages produce (FR-027).
// I7. FAIL-CLOSED-VALIDATION — `parseRenderedView` REJECTS a node with `kind: 'iframe'` and (by the
//     shipped default) any unknown kind; it never throws and never executes input (Principle 6,
//     Principle 5, FR-029).
// I8. AUTHZ-DEFAULT-ALLOW — with NO `authorizationPort` injected, every page/project that passes the
//     session gate is visible (today's behaviour is unchanged); the seam only ever NARROWS (FR-028,
//     NFR-002 additive).
// I9. AUTHZ-FAIL-CLOSED — an injected port returning `null` (or rejecting) DENIES (403/empty scope);
//     a denied scope filters the page registry + project list so the host's tenant boundary holds
//     (NFR-006, FR-031).
// I10. CORS-DEFAULT-OFF — no `Access-Control-*` header is emitted unless `cors.origins` is non-empty;
//      the loopback-only default posture is preserved (NFR-004, FR-030).
