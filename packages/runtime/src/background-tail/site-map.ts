/**
 * The declared-site-map bootstrap signal (030, §8.1, FR-007).
 *
 * "Bootstrapping with no traffic: prebake the declared site map" (§8.1): the first background build
 * prebakes the routes implied by the intent (the nav/site map) rather than the demand head. This
 * module derives the `DeclaredSiteMapRef` (the bootstrap ranking signal) from the declared routes.
 *
 * Grounding: §8.1 (declared-site-map bootstrap), FR-007.
 */

import type { DeclaredRoute, DeclaredSiteMap } from '../instant-home/select-home.js';
import type { DeclaredSiteMapRef, PrebakeSignal } from './contracts.js';

/** Build the declared-site-map REF (the prebake engine's bootstrap signal input) from a site map. */
export function declaredSiteMapRef(siteMap: DeclaredSiteMap): DeclaredSiteMapRef {
  return {
    routes: siteMap.routes.map((r) => {
      const route: { path: string; intent: string; nav?: boolean } = {
        path: r.path,
        intent: r.intent,
      };
      if (r.nav !== undefined) route.nav = r.nav;
      return route;
    }),
    home: siteMap.home.path,
  };
}

/** The bootstrap prebake signal: the declared site map, eager + one-time (FR-007). */
export function bootstrapSignal(siteMap: DeclaredSiteMap): PrebakeSignal {
  return { kind: 'declared-site-map', map: declaredSiteMapRef(siteMap) };
}

/** The non-home routes (the tail set) in declared order — home is the only critical-path render. */
export function tailRoutes(siteMap: DeclaredSiteMap): DeclaredRoute[] {
  return siteMap.routes.filter((r) => r.path !== siteMap.home.path);
}
