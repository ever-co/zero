/**
 * @ever-zero/plugin-self-building — the ISLAND shape proposer (§14/§9.2, FR-012): island/component
 * selection & PROMOTION, driven by ENGAGEMENT (the traffic rollup) — no model needed.
 *
 * §9.2 names island promotion (turning a static section interactive when it earns it); §14 names it a
 * flexible shape dimension. The RICH version reasons about which component to promote with a model;
 * that is now REALIZED as an opt-in, creds-gated {@link ShapeModelBackend} (CON-001 — consumed, not
 * vendored) that scores each engagement-justified candidate and drops the below-floor ones before
 * gating. This module is the deterministic, creds-free FLOOR the model narrows: it reads
 * the TRAFFIC ROLLUP (engagement = accrued requests, the same supply signal the rendering proposer
 * folds) + the existing IA (the route manifest layouts) and proposes ADDING an interactivity island
 * to the routes whose engagement clears a floor BUT that carry NO interactive island yet — the
 * model-free stand-in for "this page is busy enough that interactivity (filter/search/sort) would pay
 * for itself".
 *
 * "Engagement warrants interactivity" with no model: a route's engagement is its request count in the
 * rollup. A route over the engagement floor whose layout is static-only (none of its islands is in
 * the known-interactive set) earns a proposal to promote ONE interactivity island onto it (the
 * configurable {@link DEFAULT_INTERACTIVITY_ISLAND}). Routes that already have an interactive island,
 * or are too quiet, are left alone. Proposals are walked HOTTEST-FIRST (engagement desc).
 *
 * Each proposal is wrapped exactly like every other shape change: it is GATED (preview + the four
 * evals) and returned as a typed {@link ShapeChange} on the `island` dimension — preview-rendered +
 * reversible like any other (FR-012/013). It ASSERTS NO FACTS: it only promotes interactivity on an
 * EXISTING route (shape, not truth — Principle 5, FR-013); the route's grounding query is unchanged.
 *
 * Creds-free + deterministic (NFR-006): the only inputs are the traffic rollup, the manifest, a
 * numeric engagement floor + the interactive-island vocabulary, and the injected gate seams (preview
 * + evals). No model, no network, no DB.
 */

import type { RouteManifest, RouteManifestEntry, ShapeChange } from '../contracts.js';
import { gateProposal, type GateDeps } from '../gate/gate.js';
import { activeRoutes } from '../manifest/route-manifest.js';
import { asShapeChange, filterByShapeModel, type ShapeModelBackend } from './propose-shape.js';
import type { TrafficRollup } from './traffic-rollup.js';

/**
 * The dimension-specific PROPOSAL payload an `island` {@link ShapeChange} carries. Describes PROMOTING
 * one interactivity island onto one EXISTING route — never a new URL, never a fact (FR-013).
 */
export interface IslandProposal {
  /** the existing route whose island set this change promotes. */
  url: string;
  /** the interactivity island being added (e.g. a filter/search/sort island). */
  promoteIsland: string;
  /** the islands the route would carry AFTER promotion (its current islands + the interactive one). */
  islands: string[];
  /** the engagement that justified the promotion (request count + recency) — provenance. */
  evidence: { engagement: number; lastSeen: string };
}

/** Thresholds + vocabulary the engagement-driven island proposer reads. */
export interface IslandThreshold {
  /**
   * Minimum accrued engagement (requests in the traffic rollup) a route must have before it earns an
   * interactivity island. Default {@link DEFAULT_INTERACTIVITY_ENGAGEMENT} (25) — busy enough that
   * interactivity pays for itself.
   */
  minEngagement?: number;
  /**
   * The set of islands considered INTERACTIVE — a route already carrying any of these is left alone
   * (it is interactive enough). Default {@link DEFAULT_INTERACTIVE_ISLANDS}. The promoted island is
   * the first member NOT already present, or {@link IslandThreshold.promoteIsland} when set.
   */
  interactiveIslands?: readonly string[];
  /**
   * The specific island to promote. Default: the first {@link IslandThreshold.interactiveIslands}
   * member the route does not already carry (so the proposal is always a NEW interactive island).
   */
  promoteIsland?: string;
}

/** The default engagement floor a route clears before it earns an interactivity island. */
export const DEFAULT_INTERACTIVITY_ENGAGEMENT = 25;
/** The default interactivity-island vocabulary (filter/search/sort — the §9.2 directory affordances). */
export const DEFAULT_INTERACTIVE_ISLANDS: readonly string[] = [
  'directory-filter',
  'search-box',
  'sort-control',
] as const;
/** The default island promoted when a route earns interactivity (the first of the vocabulary). */
export const DEFAULT_INTERACTIVITY_ISLAND = DEFAULT_INTERACTIVE_ISLANDS[0]!;

export interface ProposeIslandOptions {
  /** the engagement floor + interactive-island vocabulary (defaults above). */
  threshold?: IslandThreshold;
  /**
   * The optional MODEL-DRIVEN backend (M1, realized): when supplied, engagement-justified island
   * candidates are additionally scored by the model and those below {@link ProposeIslandOptions.minModelScore}
   * are dropped before gating (a model judging WHICH interactivity is worth promoting). Absent ⇒ the
   * deterministic engagement floor runs alone (the creds-free default). The model only narrows the set.
   */
  model?: ShapeModelBackend;
  /** the model-score floor a candidate clears when {@link ProposeIslandOptions.model} is set (default 0.5). */
  minModelScore?: number;
}

/** Clamp an engagement floor to a finite non-negative number, defaulting to `fallback`. */
function clampEngagement(value: number | undefined, fallback: number): number {
  return Number.isFinite(value as number) ? Math.max(0, value as number) : fallback;
}

/** The deduped islands an entry carries (a malformed/missing layout yields an empty section set). */
function islandsOf(entry: RouteManifestEntry): string[] {
  const islands = entry.layout?.islands;
  if (!Array.isArray(islands)) return [];
  return [...new Set(islands.filter((s) => typeof s === 'string' && s.length > 0))];
}

/**
 * Build a {@link RouteProposal}-shaped gate input for an EXISTING route, carrying its PROPOSED layout
 * (the promoted interactivity island folded in) so the gate previews the recomposed page. It asserts
 * no facts — url/intent/groundingQuery verbatim; only the island list grows (shape, FR-013).
 */
function gateInputForRoute(entry: RouteManifestEntry, islands: string[]) {
  return {
    url: entry.url,
    intent: entry.intent,
    groundingQuery: entry.groundingQuery,
    layout: { kit: entry.layout?.kit ?? '', islands },
    sourceCluster: { candidateIntent: entry.intent, members: [], weight: islands.length },
  };
}

/**
 * Propose island shape changes from the TRAFFIC ROLLUP + the existing IA. For each ACTIVE route whose
 * engagement (accrued requests) clears the floor AND that carries NO interactive island yet, gate an
 * `island` {@link ShapeChange} that promotes one interactivity island onto it.
 *
 * Routes are walked HOTTEST-FIRST (engagement desc; the rollup is pre-sorted by request count), so
 * the busiest page earns interactivity first. Only ADMITTED gate results yield a change (a
 * preview/eval failure rejects, FR-009); rejected proposals are dropped. An island tweak asserts no
 * facts, so it never degrades to a content gap.
 *
 * Creds-free + deterministic: the inputs are the rollup, the manifest, the numeric engagement floor +
 * the interactive vocabulary, and the injected gate seams (preview + evals). No model is consulted
 * (FR-012, §14). Returns the admitted promotions in hottest-first order.
 *
 * @param rollup   the per-route traffic rollup (engagement = accrued requests, §8.1)
 * @param manifest the current route manifest (only ACTIVE routes are eligible)
 * @param gate     the gate seams (preview + evals + resolved config) the change is gated through
 * @param options  the engagement floor + interactive-island vocabulary (defaults above)
 */
export async function proposeIsland(
  rollup: TrafficRollup,
  manifest: RouteManifest,
  gate: GateDeps,
  options: ProposeIslandOptions = {},
): Promise<ShapeChange[]> {
  const minEngagement = clampEngagement(
    options.threshold?.minEngagement,
    DEFAULT_INTERACTIVITY_ENGAGEMENT,
  );
  const interactive = options.threshold?.interactiveIslands ?? DEFAULT_INTERACTIVE_ISLANDS;
  const interactiveSet = new Set(interactive);

  // Index the ACTIVE routes by URL so traffic for a retired/unknown route is ignored (no orphan
  // promotion onto a dead URL — §14 IA).
  const active = new Map(activeRoutes(manifest).map((r) => [r.url, r] as const));

  // Build the engagement-justified candidate set first (hottest-first, the rollup's pre-sorted order),
  // so an optional model backend can score+filter the set BEFORE gating.
  type Candidate = {
    entry: RouteManifestEntry;
    promote: string;
    nextIslands: string[];
    engagement: number;
    lastSeen: string;
  };
  const candidates: Candidate[] = [];
  for (const stat of rollup.routes ?? []) {
    if (!Number.isFinite(stat.requests) || stat.requests < minEngagement) continue; // too quiet.
    const entry = active.get(stat.route);
    if (entry === undefined) continue; // engagement for a route not actively served — skip.

    const current = islandsOf(entry);
    // Already interactive? Leave it alone — interactivity is promoted, never duplicated.
    if (current.some((s) => interactiveSet.has(s))) continue;

    // The island to promote: the caller's choice, else the first vocabulary member not already present.
    const promote =
      options.threshold?.promoteIsland ?? interactive.find((s) => !current.includes(s));
    if (promote === undefined || current.includes(promote)) continue; // nothing new to promote.

    candidates.push({
      entry,
      promote,
      nextIslands: [...current, promote],
      engagement: stat.requests,
      lastSeen: stat.lastSeen,
    });
  }

  // M1 (realized): an injected model backend scores each candidate and drops those below the floor
  // BEFORE gating (the model only narrows the floor's set). No model ⇒ the identity (hottest-first).
  const modelled = await filterByShapeModel(
    candidates.map((cand) => ({
      candidate: {
        dimension: 'island' as const,
        url: cand.entry.url,
        proposal: gateInputForRoute(cand.entry, cand.nextIslands),
      },
      value: cand,
    })),
    options.model,
    options.minModelScore,
  );

  const changes: ShapeChange[] = [];
  for (const cand of modelled) {
    const proposal = gateInputForRoute(cand.entry, cand.nextIslands);
    const result = await gateProposal(proposal, gate, 'island');
    if (result.decision !== 'admit') continue; // a preview/eval failure rejects the promotion (FR-009).

    const islandProposal: IslandProposal = {
      url: cand.entry.url,
      promoteIsland: cand.promote,
      islands: cand.nextIslands,
      evidence: { engagement: cand.engagement, lastSeen: cand.lastSeen },
    };
    changes.push(asShapeChange('island', islandProposal, result));
  }

  return changes;
}
