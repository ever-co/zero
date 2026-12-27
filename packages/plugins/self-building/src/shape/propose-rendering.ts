/**
 * @ever-zero/plugin-self-building — the RENDERING shape proposer (§14, FR-012): tier assignment, the
 * prebake set, and cache policy, driven by the TRAFFIC ROLLUP — no model needed (the creds-free
 * dimension of the {@link ShapeProposer} surface).
 *
 * §8 (Figure 5) names the promotion ladder the runtime moves hot generations along — 3→1 (cache),
 * 1→2 (distill), 2→0 (prebake) — "always cheaper". This proposer is the OFFLINE, demand-driven
 * counterpart: it reads the per-route {@link TrafficRollup} (folded from `resolved-hit` traffic,
 * §8.1) and, for each route whose accrued traffic clears a deterministic threshold, proposes moving
 * that route to a CHEAPER serving tier (hot → Tier-0 Prebaked; warm → Tier-1 CachedGen) and adding
 * it to the prebake set. Cold routes are left where they are.
 *
 * Each proposal is wrapped exactly like every other shape change: it is GATED (preview + the four
 * evals) and returned as a typed {@link ShapeChange} on the `rendering` dimension — so a rendering
 * tweak is preview-rendered + reversible like any other (FR-012/013). It ASSERTS NO FACTS: it only
 * reassigns the serving tier / cache policy of an EXISTING route (shape, not truth — Principle 5,
 * FR-013); the route's grounding query is unchanged.
 *
 * Creds-free + deterministic (NFR-006): the only inputs are the traffic rollup, the current manifest,
 * a numeric threshold, and the injected gate seams (preview + evals). No model, no network, no DB.
 */

import { RenderTier } from '@ever-zero/runtime';
import type { RouteManifest, RouteManifestEntry, RouteProposal, ShapeChange } from '../contracts.js';
import { gateProposal, type GateDeps } from '../gate/gate.js';
import { activeRoutes } from '../manifest/route-manifest.js';
import type { TrafficRollup, TrafficRouteStat } from './traffic-rollup.js';
import { asShapeChange } from './propose-shape.js';

/** The cache policy a rendering proposal assigns alongside the target tier (§8 serve bands). */
export type CachePolicy =
  | 'edge-static' // Tier-0 Prebaked: deploy/warm from data, edge-served (~SSG).
  | 'revalidate' // Tier-1 CachedGen: prior generation reused, revalidated on change/TTL (~ISR).
  | 'on-demand'; // Tier-2/3: generated per request (template-fill / full synthesis).

/**
 * The dimension-specific PROPOSAL payload a rendering {@link ShapeChange} carries. Describes the
 * tier/prebake/cache MOVE for one existing route — never a new URL, never a fact (FR-013).
 */
export interface RenderingProposal {
  /** the existing route this rendering change targets. */
  url: string;
  /** the tier the route is currently served at (from the traffic rollup; Synthesis if unknown). */
  fromTier: RenderTier;
  /** the cheaper tier this change assigns (always ≤ fromTier — §8 "always cheaper"). */
  toTier: RenderTier;
  /** whether the route joins the prebake set (true iff toTier === Prebaked). */
  prebake: boolean;
  /** the cache policy the new tier implies. */
  cachePolicy: CachePolicy;
  /** the traffic that justified the move (request count + recency) — the provenance of the decision. */
  evidence: { requests: number; lastSeen: string };
}

/** Thresholds the traffic-driven rendering proposer clears before proposing a tier move. */
export interface RenderingThreshold {
  /**
   * Minimum accrued requests a route must have served before it earns PREBAKE (Tier-0). Default
   * {@link DEFAULT_PREBAKE_REQUESTS} (100) — only genuinely hot routes are worth warming at deploy.
   */
  minPrebakeRequests?: number;
  /**
   * Minimum accrued requests a route must have served before it earns CACHED-GEN (Tier-1). Default
   * {@link DEFAULT_CACHE_REQUESTS} (20). Routes between this and the prebake floor are promoted to a
   * revalidated cache rather than all the way to prebake.
   */
  minCacheRequests?: number;
}

/** The default request floor a route clears before it earns prebake (Tier-0). */
export const DEFAULT_PREBAKE_REQUESTS = 100;
/** The default request floor a route clears before it earns cached-gen (Tier-1). */
export const DEFAULT_CACHE_REQUESTS = 20;

/** The cache policy each render tier implies (§8 serve bands). */
function cachePolicyForTier(tier: RenderTier): CachePolicy {
  if (tier === RenderTier.Prebaked) return 'edge-static';
  if (tier === RenderTier.CachedGen) return 'revalidate';
  return 'on-demand';
}

/**
 * The tier a route is CURRENTLY served at, inferred from its traffic rollup: the cheapest tier that
 * accounts for the plurality of its served requests. With no tier signal at all we assume the most
 * expensive band (Synthesis) — the conservative reading that leaves the most room to promote.
 */
export function currentTierOf(stat: TrafficRouteStat): RenderTier {
  const hits = stat.tierHits ?? {};
  let bestTier: RenderTier | undefined;
  let bestCount = -1;
  for (const tier of [
    RenderTier.Prebaked,
    RenderTier.CachedGen,
    RenderTier.TemplateFill,
    RenderTier.Synthesis,
  ]) {
    const count = hits[tier] ?? 0;
    // Strict `>` keeps the CHEAPEST tier on a tie (the loop visits cheap → expensive).
    if (count > bestCount) {
      bestCount = count;
      bestTier = tier;
    }
  }
  return bestCount > 0 && bestTier !== undefined ? bestTier : RenderTier.Synthesis;
}

/**
 * The cheaper target tier a route's traffic earns, or `undefined` if it is too cold to move OR is
 * already at/below the tier its traffic earns (no downgrade — §8 promotions are "always cheaper").
 *
 * @param stat     the route's folded traffic
 * @param fromTier the tier the route is currently served at
 * @param floors   the resolved request thresholds
 */
export function targetTierFor(
  stat: TrafficRouteStat,
  fromTier: RenderTier,
  floors: { prebake: number; cache: number },
): RenderTier | undefined {
  const earned =
    stat.requests >= floors.prebake
      ? RenderTier.Prebaked
      : stat.requests >= floors.cache
        ? RenderTier.CachedGen
        : undefined;
  if (earned === undefined) return undefined; // too cold to warm.
  // Only ever move to a CHEAPER tier (lower enum ordinal). Already at/under the earned tier ⇒ no-op.
  return earned < fromTier ? earned : undefined;
}

/** Clamp a request floor to a finite non-negative integer, defaulting to `fallback`. */
function clampFloor(value: number | undefined, fallback: number): number {
  return Number.isFinite(value as number) ? Math.max(0, Math.floor(value as number)) : fallback;
}

export interface ProposeRenderingOptions {
  /** request floors for prebake / cache promotion (default {@link DEFAULT_PREBAKE_REQUESTS} / {@link DEFAULT_CACHE_REQUESTS}). */
  threshold?: RenderingThreshold;
}

/**
 * Build a {@link RouteProposal} for an EXISTING manifest entry so the rendering change can be gated
 * (preview + evals) on the SAME machinery route creation uses. It re-states the existing route's
 * four invariants (url/intent/groundingQuery/layout) verbatim — no new URL, no new facts — and
 * carries a one-member synthetic cluster (the gate reads only `weight` for the degraded-gap branch,
 * which a rendering tweak never hits since it asserts no facts).
 */
function proposalForExistingRoute(entry: RouteManifestEntry, requests: number): RouteProposal {
  return {
    url: entry.url,
    intent: entry.intent,
    groundingQuery: entry.groundingQuery,
    layout: entry.layout,
    sourceCluster: {
      candidateIntent: entry.intent,
      members: [],
      weight: requests,
    },
  };
}

/**
 * Propose rendering-shape changes from a traffic rollup. For each ACTIVE route in the manifest whose
 * accrued traffic clears a tier floor AND would move it to a cheaper tier, gate a `rendering`
 * {@link ShapeChange} that reassigns the route's tier / prebake-set membership / cache policy.
 *
 * Routes are walked HOTTEST-FIRST (the rollup is pre-sorted by request count), so the heaviest
 * traffic is promoted first. Only ADMITTED gate results yield a change (a preview/eval failure
 * rejects, exactly like route creation, FR-009); rejected proposals are dropped — a rendering tweak
 * never degrades to a content gap (it asserts no facts, so there is no thin-page risk, FR-017).
 *
 * Creds-free + deterministic: the inputs are the rollup, the manifest, the numeric floors, and the
 * injected gate seams (preview + evals). No model is consulted (FR-012, §14). Returns the admitted
 * changes in hottest-first order.
 *
 * @param rollup   the per-route traffic rollup (resolved-hit supply side, §8.1)
 * @param manifest the current route manifest (only ACTIVE routes are eligible)
 * @param gate     the gate seams (preview + evals + resolved config) the change is gated through
 * @param options  the request floors (default prebake 100 / cache 20)
 */
export async function proposeRendering(
  rollup: TrafficRollup,
  manifest: RouteManifest,
  gate: GateDeps,
  options: ProposeRenderingOptions = {},
): Promise<ShapeChange[]> {
  const floors = {
    prebake: clampFloor(options.threshold?.minPrebakeRequests, DEFAULT_PREBAKE_REQUESTS),
    cache: clampFloor(options.threshold?.minCacheRequests, DEFAULT_CACHE_REQUESTS),
  };

  // Index the ACTIVE routes by URL so a traffic stat for a retired/unknown route is ignored — the
  // loop never re-renders a route that is not in the live URL space.
  const active = new Map(activeRoutes(manifest).map((r) => [r.url, r] as const));

  const changes: ShapeChange[] = [];
  for (const stat of rollup.routes ?? []) {
    const entry = active.get(stat.route);
    if (entry === undefined) continue; // traffic for a route not actively served — skip.

    const fromTier = currentTierOf(stat);
    const toTier = targetTierFor(stat, fromTier, floors);
    if (toTier === undefined) continue; // too cold, or already at/under the earned tier.

    const proposal = proposalForExistingRoute(entry, stat.requests);
    const result = await gateProposal(proposal, gate, 'rendering');
    if (result.decision !== 'admit') continue; // a preview/eval failure rejects the tweak (FR-009).

    const renderingProposal: RenderingProposal = {
      url: entry.url,
      fromTier,
      toTier,
      prebake: toTier === RenderTier.Prebaked,
      cachePolicy: cachePolicyForTier(toTier),
      evidence: { requests: stat.requests, lastSeen: stat.lastSeen },
    };
    changes.push(asShapeChange('rendering', renderingProposal, result));
  }

  return changes;
}
