/**
 * The versioned, platform-consumable JSON HTTP surface — `GET /_ever/api/v1/{pages,view,surfaces}`
 * (spec 048 FR-017..FR-026, NFR-005..NFR-008; contract ui-json-api.ts §1, vendored). Pure handlers
 * over `(registry, view, kitVersion, scope)` — `serve.ts`'s `dispatch` delegates here BEFORE the
 * HTML fallback and AFTER `access.verify` (invariants I1/I5), so the JSON endpoints sit behind the
 * SAME session-token gate as the HTML surface (FR-023).
 *
 * Every response is an {@link ApiEnvelope} (`apiVersion: 'v1'` + the live `kitVersion`) with
 * `application/json; charset=utf-8` (FR-022, I3). `…/view?route=<r>` serialises the SAME internal
 * `view(r)` the HTML path renders — JSON and HTML never drift in DATA (FR-021, I2). An unknown
 * route gets a TYPED `404` envelope, never a silent fall-through to the project list (the shipped
 * FR-026 default, behind this seam and revisable by Governance — I4); an unknown `/_ever/api/*`
 * path gets the same typed `404` treatment. No CORS header is emitted by default (FR-030, I10 —
 * see `serve.ts`'s opt-in `cors.origins`).
 */

import { CATALOG } from '../render/kit/catalog.js';
import type { DashboardPageRegistry, PageTier } from '../render/page-registry.js';
import type { RenderedView } from '../render/render-dashboard.js';
import { matchAllowed, scopeEntries } from './authorize.js';
import type { ViewerScope } from './authorize.js';
import { serializeView, UI_API_VERSION } from '../validate/parse-rendered-view.js';
import type { ApiEnvelope } from '../validate/parse-rendered-view.js';

export { UI_API_VERSION };
export type { ApiEnvelope };

/**
 * The whole reserved API namespace (any version). A path under this root that is NOT a known `v1`
 * endpoint gets a typed 404 envelope — never the HTML fallback (so a consumer probing `/v2/` gets
 * an honest JSON signal).
 */
export const UI_API_ROOT = '/_ever/api/' as const;

/**
 * The reserved, versioned JSON API path prefix — under the same `/_ever/` namespace the
 * client-asset prefix already reserves, with an explicit `v1` segment so the contract can evolve
 * to `/v2/` without breaking `v1` callers.
 */
export const UI_API_PREFIX = '/_ever/api/v1/' as const;

/** The three JSON endpoints' path suffixes (appended to {@link UI_API_PREFIX}). */
export const UI_API_ENDPOINTS = {
  pages: 'pages',
  view: 'view',
  surfaces: 'surfaces',
} as const;

/** The JSON content type every API response carries (FR-020). */
export const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

/** `GET …/pages` → metadata for every registered page, in registry order (FR-020/FR-024). */
export interface PagesResponse {
  readonly pages: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    /** A serialisable route descriptor: the exact string, or `{ pattern: <RegExp source> }`. */
    readonly route: string | { readonly pattern: string };
    readonly tier: PageTier;
    readonly nav?: { readonly group: string; readonly label: string; readonly order?: number };
    /** The plugin that contributed the page (`'@ever-zero/plugin-ui'` for a built-in — FR-024). */
    readonly plugin: string;
  }>;
}

/** `GET …/view?route=<r>` → the {@link RenderedView} for a route (the HTML view's JSON twin). */
export type ViewResponse = RenderedView;

/** `GET …/surfaces` → the capability list a host feature-detects against (FR-020). */
export interface SurfacesResponse {
  readonly apiVersion: 'v1';
  readonly kitVersion: string;
  /** Registered page ids (built-in + contributed), in registry order, scoped to the viewer. */
  readonly pageIds: readonly string[];
  /** The node kinds the running catalog supports (`CATALOG.nodes`). */
  readonly nodeKinds: readonly string[];
  /** The names of plugins that contributed visible pages (deduped, first-seen order). */
  readonly contributors: readonly string[];
}

/** Typed API error codes (the FR-026 unknown-route default + its siblings). */
export type ApiErrorCode = 'unknown-endpoint' | 'unknown-route' | 'missing-route' | 'forbidden';

/** The typed error payload carried in a non-2xx envelope's `data` (FR-026). */
export interface ApiErrorBody {
  readonly error: {
    readonly code: ApiErrorCode;
    readonly message: string;
    /** The offending route, when the error concerns one. */
    readonly route?: string;
  };
}

/**
 * Optional CORS opt-in for cross-origin consumption of the JSON API (FR-030, invariant I10). The
 * DEFAULT is CORS OFF — no `Access-Control-*` header is ever emitted unless `origins` is a
 * non-empty exact-match allowlist (never `'*'`); the shipped posture is that a platform consumes
 * the IR in-process via the `'./api'` import or mounts the dispatcher inside its own server.
 * Routed to Governance behind this seam.
 */
export interface ApiCorsConfig {
  /** Exact allowed origins. Empty/absent ⇒ CORS off (same-origin only). */
  readonly origins?: readonly string[];
}

/** One resolved API response: status + JSON body (already stringified) + content type. */
export interface ApiResponse {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
}

/** What the handlers need from `serve()` — the registry, the SAME `view(route)`, and the scope. */
export interface ApiRequestDeps {
  readonly registry: DashboardPageRegistry;
  /** The SAME internal view producer the HTML path uses (FR-021 — data equivalence). */
  view(route: string): RenderedView;
  /** The live render-kit version (`CATALOG.version`). */
  readonly kitVersion: string;
  /** The viewer's scope (allow-all when no `authorizationPort` is injected — FR-031). */
  readonly scope: ViewerScope;
}

/** Wrap `data` in the versioned envelope and stringify (every response — FR-022). */
function jsonResponse(status: number, kitVersion: string, data: unknown): ApiResponse {
  const envelope: ApiEnvelope<unknown> = { apiVersion: UI_API_VERSION, kitVersion, data };
  return { status, contentType: JSON_CONTENT_TYPE, body: JSON.stringify(envelope) };
}

/** A typed error envelope (FR-026 — an honest signal, never a silent fall-through). */
export function apiError(
  status: number,
  kitVersion: string,
  code: ApiErrorCode,
  message: string,
  route?: string,
): ApiResponse {
  const data: ApiErrorBody = {
    error: { code, message, ...(route !== undefined ? { route } : {}) },
  };
  return jsonResponse(status, kitVersion, data);
}

/**
 * Resolve a `GET` under {@link UI_API_ROOT} to its JSON response. `pathname` MUST already be under
 * the API root (the dispatcher's branch guard); the session token was already verified upstream
 * (FR-023) and `deps.scope` already reflects the (optional) authorization port's decision.
 */
export function handleApiRequest(
  pathname: string,
  searchParams: URLSearchParams,
  deps: ApiRequestDeps,
): ApiResponse {
  const { registry, kitVersion, scope } = deps;
  if (!pathname.startsWith(UI_API_PREFIX)) {
    return apiError(
      404,
      kitVersion,
      'unknown-endpoint',
      `unknown API path '${pathname}' — this server speaks '${UI_API_PREFIX}{pages|view|surfaces}'`,
    );
  }
  const endpoint = pathname.slice(UI_API_PREFIX.length);

  if (endpoint === UI_API_ENDPOINTS.pages) {
    const visible = scopeEntries(registry.entries(), scope);
    const data: PagesResponse = {
      pages: visible.map(({ page, plugin }) => ({
        id: page.id,
        title: page.title,
        route: typeof page.route === 'string' ? page.route : { pattern: page.route.pattern.source },
        tier: page.tier,
        ...(page.nav !== undefined ? { nav: page.nav } : {}),
        plugin,
      })),
    };
    return jsonResponse(200, kitVersion, data);
  }

  if (endpoint === UI_API_ENDPOINTS.surfaces) {
    const visible = scopeEntries(registry.entries(), scope);
    const contributors: string[] = [];
    for (const { plugin } of visible) {
      if (!contributors.includes(plugin)) contributors.push(plugin);
    }
    const data: SurfacesResponse = {
      apiVersion: UI_API_VERSION,
      kitVersion,
      pageIds: visible.map((e) => e.page.id),
      nodeKinds: CATALOG.nodes,
      contributors,
    };
    return jsonResponse(200, kitVersion, data);
  }

  if (endpoint === UI_API_ENDPOINTS.view) {
    const route = searchParams.get('route');
    if (route === null || route === '') {
      return apiError(400, kitVersion, 'missing-route', "the 'route' query parameter is required");
    }
    const match = registry.match(route);
    if (!match) {
      // FR-026 shipped default: a TYPED 404 envelope — stricter than the HTML fall-through.
      return apiError(404, kitVersion, 'unknown-route', `no page matches route '${route}'`, route);
    }
    if (!matchAllowed(match, scope)) {
      return apiError(403, kitVersion, 'forbidden', `route '${route}' is outside this viewer's scope`, route);
    }
    // The SAME view(route) output the HTML path embeds (FR-021 — data byte-equivalence).
    return {
      status: 200,
      contentType: JSON_CONTENT_TYPE,
      body: JSON.stringify(serializeView(deps.view(route), kitVersion)),
    };
  }

  return apiError(
    404,
    kitVersion,
    'unknown-endpoint',
    `unknown API endpoint '${endpoint}' — expected one of pages | view | surfaces`,
  );
}
