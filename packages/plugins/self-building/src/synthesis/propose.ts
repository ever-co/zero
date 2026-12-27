/**
 * @ever-zero/plugin-self-building — propose: a viable check → a route; an unviable check → a gap.
 *
 * The load-bearing guardrail (§8.1; FR-006/007/017). A VIABLE grounding-check becomes a
 * `RouteProposal` carrying exactly {url, intent, groundingQuery, layout} — and ASSERTS NO FACTS
 * (the facts come from the grounding query at render time; shape, not truth — FR-013, NFR-001). An
 * UNVIABLE check becomes a `ContentGap` (never a route, never a page — the anti-thin-content
 * invariant, FR-007/017): the underlying demand stays observable for the operator.
 *
 * Near-duplicate reconciliation (spec edge case; [NEEDS CLARIFICATION]): the proposer is given the
 * CURRENT manifest so a cluster resolving to a URL that already exists is NOT re-proposed — it
 * grows the MISSING set, not the existing one.
 */

import type {
  ContentGap,
  DemandCluster,
  GroundingCheck,
  LayoutRef,
  RouteManifest,
  RouteProposal,
} from '../contracts.js';
import { slugify } from '../genesis/seed-ia.js';
import { exactUrlResolver, warmSeam, type NearDuplicateResolver } from '../seams.js';

/** How many exemplars a gap surfaces to the operator by default (the §8.1 "a few" rule of thumb). */
export const DEFAULT_GAP_EXEMPLARS = 5;

/** Default kit/island layout for a synthesized route (an index over the grounded collection). */
function defaultLayout(): LayoutRef {
  return { kit: 'html', islands: ['directory-index'] };
}

export interface ProposeOptions {
  /** The current committed manifest, to reconcile against (avoid re-proposing existing URLs). */
  manifest?: RouteManifest;
  /** Layout chooser for a viable cluster (§9.2 kit/islands). Default: a directory-index layout. */
  chooseLayout?: (check: GroundingCheck) => LayoutRef;
  /**
   * The near-duplicate reconciliation seam (028 swap-point), selectable by the caller. Default:
   * {@link exactUrlResolver} (the deterministic exact active-URL collision floor). The opt-in upgrade
   * is the semantic-overlap resolver ({@link createSemanticNearDuplicateResolver}), which slots in
   * here UNCHANGED. NOTE: that resolver is model-backed and warmable — its `resolve` is synchronous, so
   * its intents must be pre-embedded first. The offline pass warms it before calling this; a DIRECT
   * caller should either pre-`warm()` the resolver (over the proposal + active route intents) or use the
   * async {@link proposeOrGapAsync}, which warms a warmable resolver for you.
   */
  nearDuplicate?: NearDuplicateResolver;
  /**
   * How many exemplars a degraded gap carries. Default {@link DEFAULT_GAP_EXEMPLARS} (5). OPTIONAL
   * with the prior hard-coded default so existing callers are unaffected.
   */
  maxGapExemplars?: number;
}

/** Derive a stable, crawlable URL for a viable cluster's candidate intent (Principle 11). */
export function urlForIntent(intent: string): string {
  const slug = slugify(intent);
  return slug ? `/${slug}` : '/';
}

/**
 * Collect the distinct exemplars across a cluster's members, capped (shared by the gap producers so
 * the "a few exemplars per gap" rule lives in ONE place). Deterministic over the member order.
 *
 * @param cluster the cluster whose member exemplars are surfaced
 * @param max     the cap (default {@link DEFAULT_GAP_EXEMPLARS})
 */
export function gapExemplarsFromCluster(
  cluster: DemandCluster,
  max: number = DEFAULT_GAP_EXEMPLARS,
): string[] {
  const cap = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : DEFAULT_GAP_EXEMPLARS;
  return [...new Set((cluster.members ?? []).flatMap((m) => m.exemplars ?? []))].slice(0, cap);
}

/**
 * Build a content gap from an unviable check. `reason` distinguishes "no data at all" from
 * "data exists but below the faithfulness floor" so the operator knows what to add (data-model).
 *
 * @param check the unviable grounding-check the demand degrades from
 * @param max   exemplar cap (default {@link DEFAULT_GAP_EXEMPLARS})
 */
export function gapFromCheck(check: GroundingCheck, max: number = DEFAULT_GAP_EXEMPLARS): ContentGap {
  const { cluster } = check;
  const reason: ContentGap['reason'] =
    check.faithfulness === undefined ? 'no-backing-data' : 'below-faithfulness-floor';
  return {
    intent: cluster.candidateIntent,
    demand: cluster.weight,
    reason,
    exemplars: gapExemplarsFromCluster(cluster, max),
  };
}

/**
 * Propose a route for a viable check, or a content gap for an unviable one. When viable but the
 * URL already exists in the manifest, degrade to a gap-free no-op signalled by a `ContentGap` with
 * the demand recorded (so the operator sees the overlap) — the synthesis grows the MISSING set.
 *
 * Near-duplicate reconciliation is delegated to the {@link NearDuplicateResolver} seam (028
 * swap-point), selectable by the caller: the default {@link exactUrlResolver} catches exact active-URL
 * collisions (the deterministic floor); the opt-in semantic-overlap resolver
 * ({@link createSemanticNearDuplicateResolver}) swaps in without touching this function. This
 * function is SYNCHRONOUS, so a model-backed resolver must already be warmed (the offline pass warms it
 * before calling; {@link proposeOrGapAsync} warms a warmable resolver for a direct caller). An un-warmed
 * embedding resolver fail-safes to "novel" — so the exact-URL floor is the safe default either way.
 *
 * @param check   the grounding-check to turn into a proposal or gap
 * @param options manifest to reconcile against, layout chooser, resolver seam, exemplar cap
 */
export function proposeOrGap(
  check: GroundingCheck,
  options: ProposeOptions = {},
): RouteProposal | ContentGap {
  if (!check.canAnswerFaithfully || check.groundingQuery === undefined) {
    return gapFromCheck(check, options.maxGapExemplars);
  }

  const url = urlForIntent(check.cluster.candidateIntent);
  const layout = (options.chooseLayout ?? defaultLayout)(check);
  const candidate: RouteProposal = {
    url,
    intent: check.cluster.candidateIntent,
    groundingQuery: check.groundingQuery,
    layout,
    sourceCluster: check.cluster,
  };

  // Reconcile against the current manifest via the resolver seam (never re-propose an existing URL).
  const resolver = options.nearDuplicate ?? exactUrlResolver;
  const outcome = resolver.resolve(candidate, options.manifest);
  return outcome.kind === 'novel' ? outcome.proposal : outcome.gap;
}

/**
 * Async convenience over {@link proposeOrGap} that PRE-EMBEDS a model-backed (warmable) resolver before
 * the synchronous resolve, so a DIRECT caller (not driving the full offline pipeline, which warms for
 * itself) can select the opt-in semantic-overlap resolver ({@link createSemanticNearDuplicateResolver}) and have it actually compare embeddings. It warms over the candidate intent + every ACTIVE route
 * intent in the manifest. With the deterministic exact-URL floor (not warmable) the warm is a no-op, so
 * this behaves IDENTICALLY to {@link proposeOrGap} — the creds-free default is unchanged. Additive: the
 * synchronous {@link proposeOrGap} is untouched and remains the primary API.
 *
 * @param check   the grounding-check to turn into a proposal or gap
 * @param options manifest to reconcile against, layout chooser, resolver seam, exemplar cap
 */
export async function proposeOrGapAsync(
  check: GroundingCheck,
  options: ProposeOptions = {},
): Promise<RouteProposal | ContentGap> {
  if (options.nearDuplicate !== undefined) {
    const activeRouteIntents = (options.manifest?.routes ?? [])
      .filter((r) => r.status === 'active')
      .map((r) => r.intent);
    await warmSeam(options.nearDuplicate, [check.cluster.candidateIntent, ...activeRouteIntents]);
  }
  return proposeOrGap(check, options);
}
