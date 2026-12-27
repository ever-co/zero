/**
 * Tier-0 · Prebaked (§8, §8.1): bake the head of the demand curve at warm.
 *
 * At warm/deploy the prebaker reads the COMMITTED traffic artifact + COMMITTED data and bakes the
 * most-demanded routes to Tier-0 (edge-served, ~SSG). It MUST NOT reach a production database
 * (§8.1, FR-016, NFR-007) — it reads only the committed artifact and resolves grounding through
 * the same GroundingProvider against committed data.
 *
 * Tier-0, like Tier-1, is a CACHE OUTCOME, not a `selectTier` choice: prebaking simply pre-fills
 * the cache so the route is an L1 hit on the first live request.
 *
 * Grounding: §8 (Prebaked ~SSG), §8.1 (warm from committed artifact), FR-015/016, NFR-007.
 */

import { WarmReachedDbError } from "../errors.js";
import type { RouteManifest, TrafficArtifact } from "../types.js";

/** A single route the prebaker should bake, ranked by committed demand. */
export interface PrebakeTarget {
  route: string;
  requestCount: number;
  /** Whether the promotion loop explicitly flagged this route for prebake (FR-013). */
  prebakeCandidate: boolean;
}

/** How deep down the demand curve to bake by default (the "head" of the curve, §8). */
export const DEFAULT_PREBAKE_HEAD = 20;

/**
 * Select the prebake targets from a COMMITTED traffic artifact: every explicit prebake candidate,
 * plus the head of the demand curve by request count, intersected with the route manifest so we
 * never bake a route that no longer exists.
 *
 * @param artifact the committed `.ever/traffic/` rollup (NOT a live DB — see assertCommittedOnly)
 * @param manifest the current route manifest (concrete + parameterized)
 * @param head how many top-demand routes to include (default DEFAULT_PREBAKE_HEAD)
 */
export function selectPrebakeTargets(
  artifact: TrafficArtifact,
  manifest: RouteManifest,
  head: number = DEFAULT_PREBAKE_HEAD,
): PrebakeTarget[] {
  const valid = new Set(manifest.routes.map((r) => r.pattern));
  // Clamp the head to a non-negative integer so a stray negative/fractional value can't misbehave.
  const limit = Math.max(0, Math.trunc(head));

  const ranked = [...artifact.routes]
    .filter((r) => valid.has(r.route))
    // Most-demanded first; tie-break by route so the selection is DETERMINISTIC and diffable (§8.1).
    .sort((a, b) => b.requestCount - a.requestCount || a.route.localeCompare(b.route));

  const targets: PrebakeTarget[] = [];
  const seen = new Set<string>();

  // Always bake explicit candidates first (the promotion loop's 2→0 decision).
  for (const r of ranked) {
    if (r.prebakeCandidate && !seen.has(r.route)) {
      targets.push({ route: r.route, requestCount: r.requestCount, prebakeCandidate: true });
      seen.add(r.route);
    }
  }
  // Then fill the head of the curve up to `limit` (explicit candidates above already count toward it).
  for (const r of ranked) {
    if (targets.length >= limit) break;
    if (!seen.has(r.route)) {
      targets.push({ route: r.route, requestCount: r.requestCount, prebakeCandidate: false });
      seen.add(r.route);
    }
  }
  return targets;
}

/**
 * Guard: the warm path MUST read only the committed artifact, never a production DB. The prebaker
 * passes the artifact source here; if it looks like a live DB connection string we refuse (NFR-007).
 * This is a defensive seam — the kernel enforces capability scoping, but the runtime fails loud.
 */
export function assertCommittedOnly(artifactSource: string): void {
  // A committed artifact is a file path under .ever/traffic/; a DB URL is forbidden at warm.
  if (/^[a-z]+:\/\//i.test(artifactSource) && !/^file:\/\//i.test(artifactSource)) {
    throw new WarmReachedDbError(artifactSource);
  }
}
