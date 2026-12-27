/**
 * The background-tail orchestrator — home-first → enqueue the declared tail → resolve via the seam
 * (030, §41 / §60 / §8.1, FR-002/FR-005/FR-009).
 *
 * Drives the killer-demo turn AFTER home resolves: builds the tail step list (declared routes minus
 * home + any Tier-3 components, ranked by the prebake signal) and ENQUEUES it to the BackgroundBuild
 * seam — the response NEVER awaits the tail (FR-002). The durable multi-route tail is handed to
 * `bg.enqueue` (it must not be held in the starting request, which may time out — FR-005); short
 * post-response work (warm nav cache, telemetry) is `bg.runShortWork` (FR-004). The tail IS the
 * §8.1 prebake/promotion loop, just kicked with a declared-site-map (bootstrap) or traffic-curve
 * (steady-state) signal — no second build path (FR-009).
 *
 * Grounding: §41/§60 (instant home + background tail), §8.1 (same machinery), FR-002/004/005/009.
 */

import { makeBuildStep } from './build-step.js';
import { tailRoutes } from './site-map.js';
import { navTargets, warmNavCache } from './short-work.js';
import { selectPrebakeTargets } from '../tiers/tier0-prebake.js';
import type {
  BackgroundBuild,
  BuildStep,
  PrebakeSignal,
  RenderPipeline,
  SingleFlightRegistry,
  TrafficRollupRef,
} from './contracts.js';
import type { DeclaredRoute, DeclaredSiteMap } from '../instant-home/select-home.js';
import type { RouteManifest, TrafficArtifact } from '../types.js';

/** The enqueued tail: the ranked non-home steps + the signal that ranked them. */
export interface BackgroundTail {
  steps: BuildStep[];
  signal: PrebakeSignal;
}

/** Versions used to build each step's idempotency key (route + kit + data version, §8/§10). */
export interface TailVersions {
  kitVersion: string;
  dataVersion: string;
}

/**
 * Resolve a `traffic-curve` signal's referenced rollup to a concrete {@link TrafficArtifact}. The
 * signal carries only a {@link TrafficRollupRef} `{ id }` (§8.1); the host supplies this resolver so
 * the orchestrator can read the committed artifact (e.g. via the 012 `readCommittedArtifact` helper)
 * WITHOUT the runtime owning the repo IO. Returns `undefined` when the rollup cannot be resolved
 * (the tail then keeps declared order — the safe bootstrap fallback).
 */
export type RollupResolver = (ref: TrafficRollupRef) => TrafficArtifact | undefined;

/**
 * Order the tail's declared routes by the 012 traffic curve when a `traffic-curve` signal + a resolved
 * artifact + a manifest are available; otherwise keep declared order (bootstrap, FR-007). ONE engine,
 * ONE ranking (FR-008/009): the steady-state order is exactly `selectPrebakeTargets`'s — demand-ranked
 * routes first (intersected with the manifest), then any declared-but-unranked tail routes in declared
 * order so nothing the site map declares is dropped. PURE + exported for tests.
 */
export function orderTailRoutes(
  declared: DeclaredRoute[],
  signal: PrebakeSignal,
  deps: { manifest?: RouteManifest; resolveArtifact?: RollupResolver },
): DeclaredRoute[] {
  if (signal.kind !== 'traffic-curve' || !deps.manifest || !deps.resolveArtifact) return declared;
  const artifact = deps.resolveArtifact(signal.rollup);
  if (!artifact) return declared; // unresolved rollup ⇒ declared order (safe bootstrap fallback)

  // The 012 ranking: most-demanded routes first (already manifest-intersected + deterministic).
  const rankedRoutes = selectPrebakeTargets(artifact, deps.manifest).map((t) => t.route);
  const rank = new Map(rankedRoutes.map((route, i) => [route, i]));
  // Stable sort: ranked routes by their demand rank; unranked declared routes keep declared order
  // AFTER the ranked ones (a large sentinel rank), tie-broken by their original declared index.
  return declared
    .map((route, index) => ({ route, index }))
    .sort((a, b) => {
      const ra = rank.get(a.route.path) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(b.route.path) ?? Number.MAX_SAFE_INTEGER;
      return ra - rb || a.index - b.index;
    })
    .map((e) => e.route);
}

/**
 * Enqueue the background tail. Builds a single-flighted BuildStep per non-home route, enqueues each
 * to the durable job (NOT held in the request — FR-005), and kicks bounded short work to warm the
 * nav cache (FR-004). Returns the enqueued tail descriptor; it is NEVER awaited on the response
 * path (FR-002, D1). For a single-route site the tail is empty (no durable job needed).
 *
 * RANKING (FR-008/009): on a `traffic-curve` signal, when a `manifest` + `resolveArtifact` are
 * supplied the tail is ordered by the 012 demand curve (`selectPrebakeTargets`) — the SAME ranking
 * the prebaker uses, no second order. On bootstrap (`declared-site-map`) or when the rollup is
 * unresolved, the tail keeps declared order (FR-007). DEFAULT (no manifest/resolver) = declared order,
 * byte-identical to before — additive.
 */
export async function enqueueTail(args: {
  siteMap: DeclaredSiteMap;
  signal: PrebakeSignal;
  bg: BackgroundBuild;
  pipeline: RenderPipeline;
  singleFlight: SingleFlightRegistry;
  versions: TailVersions;
  /** optional cache-warm fn for short work over the nav targets (FR-004). */
  warm?: (route: DeclaredRoute) => Promise<void>;
  /** optional route manifest — required (with `resolveArtifact`) to rank by the 012 curve (FR-008). */
  manifest?: RouteManifest;
  /** optional rollup resolver — resolves a `traffic-curve` signal's ref to the committed artifact (FR-008). */
  resolveArtifact?: RollupResolver;
}): Promise<BackgroundTail> {
  const { siteMap, signal, bg, pipeline, singleFlight, versions, warm, manifest, resolveArtifact } = args;

  // Order the tail by the 012 traffic curve on a steady-state signal; declared order on bootstrap.
  const ordered = orderTailRoutes(tailRoutes(siteMap), signal, {
    ...(manifest ? { manifest } : {}),
    ...(resolveArtifact ? { resolveArtifact } : {}),
  });

  const steps = ordered.map((route) =>
    makeBuildStep({
      route: route.path,
      intent: route.intent,
      key: { route: route.path, kitVersion: versions.kitVersion, dataVersion: versions.dataVersion },
      pipeline,
      singleFlight,
    }),
  );

  // Hand the durable multi-route tail to the seam — enqueue, never await on the response path.
  for (const step of steps) {
    await bg.enqueue(step); // enqueue resolves quickly; the build runs in the durable job (FR-005)
  }

  // Bounded short work: warm the immediate nav targets (FR-004) — not the route tail.
  if (warm) {
    const nav = navTargets(siteMap.routes).filter((r) => r.path !== siteMap.home.path);
    if (nav.length > 0) warmNavCache(bg, nav, warm);
  }

  return { steps, signal };
}
