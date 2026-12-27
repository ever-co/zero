/**
 * Link integrity (§11, FR-019, NFR-004): validate every emitted link; repair or drop dangling ones.
 *
 * A generated plan wants to emit links; each MUST validate against the current route manifest. An
 * unresolved link is REPAIRED or DROPPED — never served as a dangling link (FR-019). This runs at
 * Project, before the plan reaches a client.
 *
 * Grounding: §11, FR-019, NFR-004. Nothing invented.
 */

import type { EmittedLink, RenderPlan } from "../types.js";
import type { ManifestResolver } from "./manifest.js";

export interface LinkIntegrityReport {
  /** The plan with links resolved/dropped — safe to project. */
  plan: RenderPlan;
  /** Links that resolved against the manifest. */
  resolved: string[];
  /** Links that were dropped because they matched no manifest route. */
  dropped: string[];
}

/** A function that maps a dangling link to a valid route, or `null` to drop it. */
export type LinkRepair = (link: EmittedLink) => string | null;

/**
 * Validate and heal a plan's emitted links against the manifest. Each link is marked resolved if
 * it matches a route; otherwise it is dropped (the default safe action). A `repair` hook may map a
 * dangling link to a valid one before it is dropped.
 *
 * Defensive: a plan with no `links` array (a malformed upstream plan on the hot path) is treated as
 * having zero links rather than throwing. Manifest lookups are memoized within the call so a plan
 * that emits the same route many times resolves it once.
 *
 * @param plan the generated plan (post-validation)
 * @param resolver the manifest resolver
 * @param repair optional: map a dangling link to a valid route, or null to drop it
 */
export function enforceLinkIntegrity(
  plan: RenderPlan,
  resolver: ManifestResolver,
  repair?: LinkRepair,
): LinkIntegrityReport {
  const resolved: string[] = [];
  const dropped: string[] = [];
  const keptLinks: EmittedLink[] = [];

  // Memoize manifest resolution within this call — a plan often emits the same route repeatedly.
  const resolutionCache = new Map<string, boolean>();
  const resolves = (route: string): boolean => {
    const cached = resolutionCache.get(route);
    if (cached !== undefined) return cached;
    const ok = resolver.resolves(route);
    resolutionCache.set(route, ok);
    return ok;
  };

  const links = plan.links ?? [];
  for (const link of links) {
    if (resolves(link.toRoute)) {
      keptLinks.push({ toRoute: link.toRoute, resolved: true });
      resolved.push(link.toRoute);
      continue;
    }
    // Dangling: try to repair, else drop. Never serve a dangling link (FR-019).
    const repaired = repair?.(link) ?? null;
    if (repaired !== null && resolves(repaired)) {
      keptLinks.push({ toRoute: repaired, resolved: true });
      resolved.push(repaired);
    } else {
      dropped.push(link.toRoute);
    }
  }

  return {
    plan: { ...plan, links: keptLinks },
    resolved,
    dropped,
  };
}
