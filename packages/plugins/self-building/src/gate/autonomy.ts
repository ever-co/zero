/**
 * @ever-zero/plugin-self-building — autonomy: how route CREATION is gated vs an edit (FR-011, gov).
 *
 * Creating a brand-new public URL is higher-stakes than re-prebaking or tweaking an existing one
 * (SEO/indexing, brand surface, doorway-page risk). Governance chose a
 * CONFIGURABLE 3-way choice for the route-CREATION gate — `autonomy.routeCreation`, DEFAULT
 * `'probation'` (synthesis-gate.policy.md §3; FR-011):
 *
 *   - `'higher-bar'`    — the PRIOR behavior, kept reachable by config: a new route clears the
 *     STRICTER {@link SelfBuildingConfig.routeCreationFaithfulnessBar} AND lands reviewed-PR-first
 *     (autonomous only after {@link SelfBuildingConfig.routeCreationAutonomyEarned}).
 *   - `'probation'` (DEFAULT) — a new route SERVES sooner (autonomously, no reviewed-PR wait) but in a
 *     `noindex`, MONITORED "probation" state: admitted at the stricter faithfulness bar, then held OUT
 *     of the sitemap by the indexing/promotion seam until it clears the probation window/criteria
 *     ({@link probationIndexingPolicyFor}, seams.ts; FR-008/§14). Probation gates EXPOSURE, not truth.
 *   - `'same-as-edits'` — a new route clears the SAME bar as an edit (the plain
 *     {@link SelfBuildingConfig.faithfulnessFloor}) and follows the edit autonomy path — fastest
 *     autonomy, least guarding.
 *
 * Editing an EXISTING route (any non-`route-set` shape dimension) is UNAFFECTED by this knob — the
 * mode only ever branches the `route-set` (route CREATION) path. Constitution P10 (self-improvement
 * reviewable + reversible) + P3 (deterministic) hold for all three modes.
 */

import {
  probationMinEngagement,
  routeCreationMode,
  type RouteCreationMode,
  type SelfBuildingConfig,
} from '../config.js';
import type { ProposalEvals, ReviewMode, ShapeDimension } from '../contracts.js';
import {
  createProbationIndexingPolicy,
  noindexUntilThresholdPolicy,
  type IndexingPromotionPolicy,
} from '../seams.js';

/**
 * The faithfulness bar that applies to a given shape dimension. Route CREATION (`route-set`) is held
 * to the STRICTER {@link SelfBuildingConfig.routeCreationFaithfulnessBar} UNLESS the creation mode is
 * `'same-as-edits'`, in which case a new route clears the SAME plain {@link SelfBuildingConfig.faithfulnessFloor}
 * an edit does (the fastest, least-guarded mode). `'higher-bar'` and `'probation'` both keep the
 * stricter bar — probation gates exposure, not the admit bar. Non-creation dimensions are unaffected.
 */
export function faithfulnessBarFor(
  dimension: ShapeDimension,
  config: SelfBuildingConfig,
): number {
  if (dimension !== 'route-set') return config.faithfulnessFloor;
  // route-set (route CREATION): the stricter bar, except under `same-as-edits` which uses the floor.
  return routeCreationMode(config) === 'same-as-edits'
    ? config.faithfulnessFloor
    : config.routeCreationFaithfulnessBar;
}

/**
 * Decide the review mode for an ADMITTED proposal on a given dimension. For route CREATION the
 * decision branches on the configured {@link RouteCreationMode}:
 *
 *   - `'higher-bar'`    — reviewed-PR by default; autonomous ONLY when route-creation autonomy has
 *     been earned AND the stricter faithfulness bar was cleared (the prior behavior, FR-010/011).
 *   - `'probation'` (DEFAULT) — autonomous: the route SERVES sooner (no reviewed-PR wait). It is held
 *     out of the sitemap (`noindex`-monitored) by the indexing seam, NOT by a reviewed-PR gate — see
 *     {@link probationIndexingPolicyFor}. (Still admitted at the stricter bar via {@link faithfulnessBarFor}.)
 *   - `'same-as-edits'` — the SAME path as an edit: autonomous iff `route-set` is a trusted
 *     {@link SelfBuildingConfig.autonomousDimensions} member (it is not, by default ⇒ reviewed-PR),
 *     exactly like any other dimension.
 *
 * Other shape dimensions (an EDIT of an existing route) are UNAFFECTED by the knob: they go
 * autonomous when their dimension is trusted, else reviewed-PR (the safe default, FR-010).
 */
export function reviewModeFor(
  dimension: ShapeDimension,
  evals: ProposalEvals,
  config: SelfBuildingConfig,
): ReviewMode {
  if (dimension === 'route-set') {
    const mode = routeCreationMode(config);
    if (mode === 'higher-bar') {
      const earned =
        config.routeCreationAutonomyEarned &&
        evals.faithfulness >= config.routeCreationFaithfulnessBar;
      return earned ? 'autonomous' : 'reviewed-pr';
    }
    if (mode === 'probation') {
      // Serves sooner: autonomous at the gate; held back from full exposure (indexing) on probation.
      return 'autonomous';
    }
    // 'same-as-edits': fall through to the SAME dimension-trust path an edit takes.
  }
  return config.autonomousDimensions.includes(dimension) ? 'autonomous' : 'reviewed-pr';
}

/**
 * Select the indexing/promotion policy a route CREATED under the current config is born with — the
 * seam that integrates the `'probation'` mode's noindex/monitored state with sitemap promotion
 * (FR-008/§14). Under `'probation'` this is the {@link createProbationIndexingPolicy} at the configured
 * probation window ({@link SelfBuildingConfig.autonomy} `probationMinEngagement`): the route is born
 * `noindex` and promoted to `index` only once it clears the probation criteria. Under the other two
 * modes there is no probation hold, so a sensible default applies (`fallback`, default
 * {@link noindexUntilThresholdPolicy} — the conservative born-noindex reading the package already uses).
 *
 * Additive: the default `fallback` is the prior commit-time indexing default, so a caller that does
 * not consult this helper is unchanged. The pipeline consults it so a probation route is held out of
 * the sitemap automatically (pipeline.ts `commit`).
 *
 * @param config   the resolved self-building config
 * @param fallback the indexing policy for the non-probation modes (default {@link noindexUntilThresholdPolicy})
 */
export function indexingPolicyForCreation(
  config: SelfBuildingConfig,
  fallback: IndexingPromotionPolicy = noindexUntilThresholdPolicy,
): IndexingPromotionPolicy {
  if (routeCreationMode(config) === 'probation') {
    return createProbationIndexingPolicy({ minEngagement: probationMinEngagement(config) });
  }
  return fallback;
}

/** Re-export for call sites that want the mode without importing config directly (gov knob). */
export type { RouteCreationMode };
