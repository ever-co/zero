/**
 * @ever-zero/plugin-self-building — the authoritative `.ever/` route set: grow / retire (§11, §14).
 *
 * Pure, deterministic helpers over the route manifest DATA (Principle 1). Genesis seeds it;
 * synthesis grows it (commit.ts); the continuous loop may RETIRE dead routes (§14, FR-012). A
 * retire is a STATUS flip, not a delete — the URL stays in the versioned manifest so the change is
 * reversible and the URL contract is auditable (Principle 11, FR-014).
 */

import type { RouteManifest, RouteManifestEntry } from '../contracts.js';

/** The route provenance origins, narrowed from the entry shape for reuse. */
export type RouteOrigin = RouteManifestEntry['origin'];

/** Look up an active entry by URL. */
export function findRoute(
  manifest: RouteManifest,
  url: string,
): RouteManifestEntry | undefined {
  return (manifest.routes ?? []).find((r) => r.url === url && r.status === 'active');
}

/** Add or replace an entry at its URL, returning a NEW versioned manifest (never mutates input). */
export function upsertRoute(
  manifest: RouteManifest,
  entry: RouteManifestEntry,
  version: string,
): RouteManifest {
  const routes = (manifest.routes ?? []).filter((r) => r.url !== entry.url);
  routes.push(entry);
  return { version, routes };
}

/**
 * Retire a route by flipping its status to 'retired' (a reversible status change, not a delete).
 * Returns a NEW versioned manifest. A no-op (same routes) if the URL isn't present/active.
 */
export function retireRoute(
  manifest: RouteManifest,
  url: string,
  version: string,
): RouteManifest {
  return {
    version,
    routes: (manifest.routes ?? []).map((r) =>
      r.url === url && r.status === 'active' ? { ...r, status: 'retired' } : r,
    ),
  };
}

/** The active (servable) routes — the live URL space (Principle 11). */
export function activeRoutes(manifest: RouteManifest): RouteManifestEntry[] {
  return (manifest.routes ?? []).filter((r) => r.status === 'active');
}

/**
 * The active routes of a given provenance (`genesis` | `synthesis` | `authored`). Composes
 * `activeRoutes` with an origin filter — useful for the operator surface (e.g. "show the routes the
 * loop synthesized") without re-deriving the predicate at each call site.
 *
 * @param manifest the route manifest to read
 * @param origin   the provenance to filter to
 */
export function routesByOrigin(manifest: RouteManifest, origin: RouteOrigin): RouteManifestEntry[] {
  return activeRoutes(manifest).filter((r) => r.origin === origin);
}

/** The active routes the synthesis loop created (`origin === 'synthesis'`) — the loop's footprint. */
export function synthesizedRoutes(manifest: RouteManifest): RouteManifestEntry[] {
  return routesByOrigin(manifest, 'synthesis');
}
