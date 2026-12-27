/**
 * RouteManifest naming consolidation (028 P2, residual 028).
 *
 * Two distinct concepts both used to surface a bare `RouteManifest`:
 *   - the 003 data-model manifest (`src/types.ts`) — exported at the package ROOT as `RouteManifest`;
 *   - the 028 self-building manifest (`src/demand/contracts.ts`) — previously re-exported only as
 *     `SelfBuildingRouteManifest`.
 *
 * The consolidation gives the self-building concept ONE clear, qualified canonical name
 * (`SelfBuildingRouteManifest`) plus a BACK-COMPAT alias (`RouteManifest`) on its own subpath barrel
 * (`src/demand`), where the un-prefixed name is unambiguous. Both names resolve to the SAME shape;
 * nothing was removed. These are compile-time checks (the file type-checking is the assertion) plus a
 * runtime sanity test that both shapes are structurally interchangeable.
 */

import { describe, it, expect } from 'vitest';
// Canonical, qualified name from the package root (028).
import type { SelfBuildingRouteManifest, RouteManifestEntry } from '../src/index.js';
// The 003 data-model manifest, still exported at the root under the bare name — UNCHANGED.
import type { RouteManifest as DataModelRouteManifest } from '../src/index.js';
// Back-compat alias on the self-building subpath barrel (the un-prefixed name is unambiguous here).
import type {
  RouteManifest as SelfBuildingRouteManifestAlias,
  SelfBuildingRouteManifest as SelfBuildingCanonicalFromSubpath,
} from '../src/demand/index.js';

describe('RouteManifest naming consolidation (028)', () => {
  it('the canonical SelfBuildingRouteManifest is a versioned route set (028 shape)', () => {
    const manifest: SelfBuildingRouteManifest = {
      version: '1',
      routes: [
        {
          url: '/jobs',
          intent: 'jobs board',
          groundingQuery: 'open roles',
          layout: { kit: 'default', islands: [] },
          origin: 'synthesis',
          status: 'active',
        } satisfies RouteManifestEntry,
      ],
    };
    expect(manifest.version).toBe('1');
    expect(manifest.routes[0]?.url).toBe('/jobs');
  });

  it('the subpath back-compat alias RouteManifest is interchangeable with the canonical name', () => {
    // Same value typed both ways — proves the alias did not fork the shape (no removal, additive).
    const viaCanonical: SelfBuildingCanonicalFromSubpath = { version: '2', routes: [] };
    const viaAlias: SelfBuildingRouteManifestAlias = viaCanonical;
    const backToCanonical: SelfBuildingRouteManifest = viaAlias;
    expect(backToCanonical.version).toBe('2');
    expect(backToCanonical.routes).toEqual([]);
  });

  it('the root RouteManifest remains the 003 data-model manifest (distinct concept, unchanged)', () => {
    // The 003 manifest is keyed by RouteEntry (pattern/parameterized), NOT the 028 RouteManifestEntry —
    // kept separate so the root `RouteManifest` name is not overloaded. A compile-time + runtime check.
    const dm: DataModelRouteManifest = {
      version: '0',
      routes: [{ pattern: '/about', parameterized: false }],
    };
    expect(dm.routes[0]?.pattern).toBe('/about');
  });
});
