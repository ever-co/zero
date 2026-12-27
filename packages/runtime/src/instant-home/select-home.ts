/**
 * Home-route selection over the declared site map (030, §41 / §65.1, FR-016).
 *
 * The HOME page is the single render the user waits on — "Time-to-live-site is bound to one page,
 * not the whole site" (§41 KEY FEATURE). `selectHome` picks the critical-path route DETERMINISTICALLY
 * (not a per-turn model pick, NFR-007): prefer an explicit index ('/'); else the first declared nav
 * route; else the first route. A single-route map ⇒ home is the only route and the tail is empty.
 *
 * Grounding: §41 (instant home), §65.1, FR-016.
 */

/** A route the intent implies — a stable, crawlable URL (Principle 11, NFR-006). */
export interface DeclaredRoute {
  path: string;
  intent: string;
  nav?: boolean;
}

export interface DeclaredSiteMap {
  routes: DeclaredRoute[];
  /** the selected critical-path route; set by selectHome when not pre-declared (FR-016). */
  home: DeclaredRoute;
}

/**
 * Select the critical-path "home" deterministically (FR-016, D6):
 *   1. an explicit index ('/' or '/index');
 *   2. else the first declared nav route (`nav: true`);
 *   3. else the first route.
 * A single-route map ⇒ that route is home (the tail is empty — spec edge case).
 *
 * TODO(NEEDS-CLARIFICATION): the exact rule when the intent implies no
 *   obvious landing page (a pure docs set, a single-route app). Current MVP rule is the index-first
 *   ladder above; the degenerate single-route case short-circuits to a no-tail foreground render.
 *   Routed to Governance.
 */
export function selectHome(routes: DeclaredRoute[]): DeclaredRoute {
  if (routes.length === 0) {
    throw new Error('selectHome: the declared site map has no routes');
  }
  const index = routes.find((r) => r.path === '/' || r.path === '/index');
  if (index) return index;
  const nav = routes.find((r) => r.nav === true);
  if (nav) return nav;
  return routes[0]!;
}

/** Build a DeclaredSiteMap with its home selected (the bootstrap shape the orchestrator consumes). */
export function buildSiteMap(routes: DeclaredRoute[]): DeclaredSiteMap {
  return { routes, home: selectHome(routes) };
}

/** Whether the site is single-route — the tail is empty and home is a plain foreground render. */
export function isSingleRoute(siteMap: DeclaredSiteMap): boolean {
  return siteMap.routes.length <= 1;
}
