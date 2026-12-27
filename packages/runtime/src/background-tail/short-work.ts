/**
 * Short post-response work — waitUntil/after() bounded cache-warm + telemetry (030, §60, FR-004).
 *
 * Short, BOUNDED post-response work (warm the cache for the 2-3 immediate nav targets, write first-
 * render telemetry) runs on the platform after-response hook (`waitUntil` / Next `after()`). It is
 * bounded by one function's duration and CANCELLED on function timeout, so it is
 * suitable ONLY for cache-warm + telemetry — NEVER the route tail (the durable multi-route tail is
 * `bg.enqueue`, FR-005). This module wraps the BackgroundBuild seam's `runShortWork`.
 *
 * Grounding: §60 (short post-response work uses the after-response hook), FR-004.
 */

import type { BackgroundBuild } from './contracts.js';
import type { DeclaredRoute } from '../instant-home/select-home.js';

/** Warm the cache for the immediate nav targets as bounded short work (FR-004). */
export function warmNavCache(
  bg: BackgroundBuild,
  navRoutes: DeclaredRoute[],
  warm: (route: DeclaredRoute) => Promise<void>,
): void {
  // ONE bounded unit of short work — never the route tail (which goes to bg.enqueue, FR-005).
  bg.runShortWork(async () => {
    for (const route of navRoutes) {
      try {
        await warm(route);
      } catch {
        // a failed warm is non-fatal — short work must never extend the user-visible response.
      }
    }
  });
}

/** Record first-render telemetry as bounded short work (FR-004). */
export function recordFirstRenderTelemetry(
  bg: BackgroundBuild,
  record: () => Promise<void>,
): void {
  bg.runShortWork(record);
}

/** The nav-eligible routes (drive short-work cache-warm — FR-004). */
export function navTargets(routes: DeclaredRoute[]): DeclaredRoute[] {
  return routes.filter((r) => r.nav === true);
}
