/**
 * The injectable AUTHORIZATION seam (spec 048 FR-028/FR-030/FR-031, NFR-006; contract
 * ui-json-api.ts §3, vendored). A multi-tenant host maps ITS identity (headers/cookies) → a
 * {@link ViewerScope}; the dashboard then filters the page list + project views to that scope on
 * BOTH surfaces (HTML + JSON) WITHOUT the host forking `serve()` — analogous to the existing
 * `RepoAccessPort` (an injectable capability `Port`, not a single-winner `*Ref`).
 *
 * Posture (invariants I8/I9):
 *   - DEFAULT-ALLOW: with no port injected, every page/project that passes the session-token gate
 *     is visible — today's behaviour, unchanged (FR-031).
 *   - FAIL-CLOSED: a port returning `null`, REJECTING, or THROWING denies (403) — never allows
 *     (the shipped treat-as-deny default of the FR-031 failure-mode clarification, routed to
 *     Governance for whether a 5xx should surface instead).
 *   - NARROW-ONLY: the scope can only ever narrow what the session gate already granted; it never
 *     widens past `access.verify` (the port runs strictly AFTER the token check in `dispatch`).
 */

import { BUILT_IN_PLUGIN } from '../render/page-registry.js';
import type { PageMatch, RegisteredPage } from '../render/page-registry.js';
import type { Workspace } from '../workspace/model.js';

/**
 * What a request is allowed to see (048 FR-028). An ABSENT axis (`projectIds`/`pageIds` undefined)
 * means "no narrowing on that axis"; an EMPTY array means "none allowed" (deny-all on that axis);
 * `allowAll*` short-circuits the axis entirely (the single-tenant local default).
 */
export interface ViewerScope {
  /** Allowed project names; ignored when {@link ViewerScope.allowAllProjects} is true. */
  readonly projectIds?: readonly string[];
  /** When true, every project is visible (the local single-session default). */
  readonly allowAllProjects?: boolean;
  /** Allowed page ids; ignored when {@link ViewerScope.allowAllPages} is true. */
  readonly pageIds?: readonly string[];
  /** When true, every registered page is visible (the local default). */
  readonly allowAllPages?: boolean;
  /** Optional opaque viewer id for diagnostics/audit (never a secret). */
  readonly viewer?: string;
}

/**
 * The minimal request shape the port inspects. Transport-agnostic on purpose (a `node:http`
 * request, a Nitro event, or a platform-synthesised request all satisfy it) — the host reads its
 * own identity from `headers`.
 */
export interface AuthorizationRequest {
  /** The request path (including any query). */
  readonly url: string;
  /** The HTTP method (the local server is GET-shaped today; the seam still exposes it). */
  readonly method?: string;
  /** Request headers (lower-cased keys) — e.g. an `authorization` bearer or a session header. */
  readonly headers: Readonly<Record<string, string | undefined>>;
}

/** The injectable authorization port (additive `ServeOptions.authorizationPort` — FR-028). */
export interface AuthorizationPort {
  /**
   * Map a request to its allowed scope, or `null` to DENY. MAY be async (a network identity
   * check). MUST be side-effect-free w.r.t. dashboard state. A rejected promise / a thrown error
   * is treated as DENY by the caller (fail closed — FR-031, NFR-006).
   */
  authorize(req: AuthorizationRequest): ViewerScope | null | Promise<ViewerScope | null>;
}

/** The allow-everything scope (today's single-session behaviour). Frozen — shared safely. */
export const ALLOW_ALL_SCOPE: ViewerScope = Object.freeze({
  allowAllProjects: true,
  allowAllPages: true,
});

/**
 * The default allow-all port (used when no `authorizationPort` is injected — FR-031, invariant I8).
 * Exposed so a host can compose/wrap it.
 */
export const allowAllAuthorizationPort: AuthorizationPort = {
  authorize: () => ALLOW_ALL_SCOPE,
};

/** Intersect one axis: `undefined` = no narrowing; an array narrows; `allowAll` short-circuits. */
function intersectAxis(
  a: { all: boolean; ids: readonly string[] | undefined },
  b: { all: boolean; ids: readonly string[] | undefined },
): { all: boolean; ids: readonly string[] | undefined } {
  if (a.all && b.all) return { all: true, ids: undefined };
  const aIds = a.all ? undefined : a.ids;
  const bIds = b.all ? undefined : b.ids;
  if (aIds === undefined) return { all: false, ids: bIds };
  if (bIds === undefined) return { all: false, ids: aIds };
  const keep = new Set(bIds);
  return { all: false, ids: aIds.filter((id) => keep.has(id)) };
}

/**
 * The INTERSECTION of two scopes (narrow-only — never wider than either): a page/project is visible
 * only when BOTH scopes allow it. The first non-empty `viewer` is kept for diagnostics.
 */
export function intersectScopes(a: ViewerScope, b: ViewerScope): ViewerScope {
  const projects = intersectAxis(
    { all: a.allowAllProjects === true, ids: a.projectIds },
    { all: b.allowAllProjects === true, ids: b.projectIds },
  );
  const pages = intersectAxis(
    { all: a.allowAllPages === true, ids: a.pageIds },
    { all: b.allowAllPages === true, ids: b.pageIds },
  );
  const viewer = a.viewer ?? b.viewer;
  return {
    ...(projects.all ? { allowAllProjects: true } : projects.ids !== undefined ? { projectIds: projects.ids } : {}),
    ...(pages.all ? { allowAllPages: true } : pages.ids !== undefined ? { pageIds: pages.ids } : {}),
    ...(viewer !== undefined ? { viewer } : {}),
  };
}

/**
 * Compose authorization ports (Ever One parity R101): EVERY port must allow, and the result is the
 * intersection of their scopes — so adding a port can only ever NARROW. Any port returning `null`,
 * throwing or rejecting denies (fail closed, FR-031). With no ports, the allow-all default.
 */
export function composeAuthorizationPorts(...ports: ReadonlyArray<AuthorizationPort | undefined>): AuthorizationPort {
  const live = ports.filter((p): p is AuthorizationPort => p !== undefined);
  if (live.length === 0) return allowAllAuthorizationPort;
  if (live.length === 1) return live[0]!;
  return {
    async authorize(req) {
      let scope: ViewerScope = ALLOW_ALL_SCOPE;
      for (const port of live) {
        const next = await port.authorize(req); // a throw / rejection propagates ⇒ the caller denies
        if (next === null) return null;
        scope = intersectScopes(scope, next);
      }
      return scope;
    },
  };
}

/**
 * The pages a HOSTED viewer may reach (Ever One parity R73): the project list (filtered to the
 * scope) and the per-project views. Every other page — deployments, domains, logs, secrets, plugins,
 * … — reads WORKSPACE-wide data, so it is denied in hosted mode (fail closed).
 */
export const HOSTED_PAGE_IDS: readonly string[] = ['projects', 'project', 'single-project'];

/**
 * Wrap a hosted platform's port so the result is ALWAYS exactly one project and project pages only
 * (R73 — "never all-projects; a blank scope is denied"): a scope that allows all projects, names none
 * or several, is DENIED; the page axis is intersected with {@link HOSTED_PAGE_IDS}.
 */
export function hostedAuthorizationPort(inner: AuthorizationPort): AuthorizationPort {
  return {
    async authorize(req) {
      const scope = await inner.authorize(req);
      if (scope === null || scope.allowAllProjects === true) return null;
      if (scope.projectIds === undefined || scope.projectIds.length !== 1) return null;
      return intersectScopes(scope, { pageIds: HOSTED_PAGE_IDS });
    },
  };
}

/** Is a page id visible under `scope`? Absent `pageIds` = no page narrowing (see {@link ViewerScope}). */
export function pageAllowed(scope: ViewerScope, pageId: string): boolean {
  if (scope.allowAllPages) return true;
  if (scope.pageIds === undefined) return true;
  return scope.pageIds.includes(pageId);
}

/** Is a project name visible under `scope`? Absent `projectIds` = no project narrowing. */
export function projectAllowed(scope: ViewerScope, projectName: string): boolean {
  if (scope.allowAllProjects) return true;
  if (scope.projectIds === undefined) return true;
  return scope.projectIds.includes(projectName);
}

/**
 * The BUILT-IN page ids whose pattern parameter is a PROJECT NAME (`/projects/<name>` and the
 * single-project catch-all). Only these get the project-axis check in {@link matchAllowed} — a
 * CONTRIBUTED pattern page's parameter is its own domain id (a deployment id, a domain name, …),
 * which the project axis must not misread.
 */
export const BUILT_IN_PROJECT_PAGE_IDS: readonly string[] = ['project', 'single-project'];

/**
 * Is a resolved route match visible under `scope`? Page-axis first (FR-028); then, for the
 * BUILT-IN project page, the project-axis check on the decoded path parameter — so
 * `…/view?route=/projects/other` (and the HTML twin) is filtered for a scoped viewer (I9).
 */
export function matchAllowed(match: PageMatch, scope: ViewerScope): boolean {
  if (!pageAllowed(scope, match.page.id)) return false;
  if (
    match.plugin === BUILT_IN_PLUGIN &&
    BUILT_IN_PROJECT_PAGE_IDS.includes(match.page.id) &&
    match.param !== undefined
  ) {
    return projectAllowed(scope, match.param);
  }
  return true;
}

/** Filter registered pages to a scope (the JSON `…/pages`/`…/surfaces` + the nav derive from this). */
export function scopeEntries(
  entries: readonly RegisteredPage[],
  scope: ViewerScope,
): readonly RegisteredPage[] {
  if (scope.allowAllPages) return entries;
  return entries.filter((e) => pageAllowed(scope, e.page.id));
}

/**
 * Filter a workspace model's project list to a scope (narrows the project-list/settings views on
 * BOTH surfaces). Identity when the scope does not narrow the project axis — the allow-all default
 * renders EXACTLY today's model (NFR-002, byte-equivalence preserved).
 */
export function scopeWorkspaceProjects(ws: Workspace, scope: ViewerScope): Workspace {
  if (scope.allowAllProjects || scope.projectIds === undefined) return ws;
  const allowed = new Set(scope.projectIds);
  return { ...ws, projects: ws.projects.filter((p) => allowed.has(p.name)) };
}
