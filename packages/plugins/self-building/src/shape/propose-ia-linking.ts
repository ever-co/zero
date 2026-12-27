/**
 * @ever-zero/plugin-self-building — the IA-LINKING shape proposer (§14, FR-012): re-derive the internal
 * link graph as a SEMANTIC IA (not a frozen folder tree), driven by CO-DEMAND — no model needed.
 *
 * §14 names IA / internal linking as a flexible shape dimension: the loop may re-derive how the
 * site's pages link to one another. The RICH version of this is a semantic link judgement by a
 * model over the manifest + content; that is now REALIZED as an opt-in, creds-gated
 * {@link ShapeModelBackend} (CON-001 — consumed, not vendored) that scores each candidate link and
 * drops the below-floor ones before gating. This module is the deterministic, creds-free FLOOR the
 * model narrows: it reads the DEMAND ROLLUP (the
 * `.ever/demand/` ledger) + the existing IA (the route manifest) and proposes an internal link
 * between two ACTIVE routes that are CO-DEMANDED — their intents share enough demand-weighted token
 * overlap that a visitor who wanted one plausibly wanted the other.
 *
 * "Co-demand" with no model: each active route is scored against the demand ledger by token overlap
 * (the same token-Jaccard the clusterer uses), so a route accrues the demand of the misses that look
 * like it. Two routes are co-demanded when their intents are token-similar AND both carry real
 * demand — the deterministic stand-in for "people who came for X also wanted Y". The heaviest
 * co-demanded pairs become proposed links, hottest-first.
 *
 * Each proposal is wrapped exactly like every other shape change: it is GATED (preview + the four
 * evals) and returned as a typed {@link ShapeChange} on the `ia-linking` dimension — preview-rendered
 * + reversible like any other (FR-012/013). It ASSERTS NO FACTS: it only proposes an internal link
 * between two EXISTING routes (shape, not truth — Principle 5, FR-013); neither route's grounding
 * query changes, and a proposed link's endpoints are always already in the live URL space (§14 IA:
 * no orphan/dangling links).
 *
 * Creds-free + deterministic (NFR-006): the only inputs are the demand ledger, the current manifest,
 * a numeric threshold, and the injected gate seams (preview + evals). No model, no network, no DB.
 */

import type { DemandLedger, RouteManifest, RouteManifestEntry, ShapeChange } from '../contracts.js';
import { normalizeIntent } from '../contracts.js';
import { gateProposal, type GateDeps } from '../gate/gate.js';
import { activeRoutes } from '../manifest/route-manifest.js';
import { jaccardSimilarity } from '../synthesis/cluster.js';
import { asShapeChange, filterByShapeModel, type ShapeModelBackend } from './propose-shape.js';

/**
 * The dimension-specific PROPOSAL payload an `ia-linking` {@link ShapeChange} carries. Describes one
 * proposed internal link between two EXISTING active routes — never a new URL, never a fact (FR-013).
 */
export interface IaLinkingProposal {
  /** the route the link originates from. */
  fromUrl: string;
  /** the route the link points to (always another ACTIVE route — no orphan/dangling, §14 IA). */
  toUrl: string;
  /** the co-demand strength that justified the link (demand-weighted token overlap) — provenance. */
  coDemand: number;
  /** the evidence behind the co-demand: the two routes' accrued demand + their intent similarity. */
  evidence: { fromDemand: number; toDemand: number; similarity: number };
}

/** Thresholds the co-demand IA-linking proposer clears before proposing a link. */
export interface IaLinkingThreshold {
  /**
   * Minimum intent token-similarity two routes must share before they count as co-demanded. Default
   * {@link DEFAULT_LINK_SIMILARITY} (0.3) — low enough to link "remote jobs" to "remote internships"
   * (they share a third of their tokens), high enough not to link everything to everything.
   */
  minSimilarity?: number;
  /**
   * Minimum accrued demand EACH endpoint must carry before the pair earns a link. Default
   * {@link DEFAULT_LINK_DEMAND} (1) — a route with zero demand-derived signal is not linked on the
   * strength of a name alone.
   */
  minDemand?: number;
  /**
   * Optional cap on how many links to propose in one turn (the strongest co-demand kept). Unset ⇒ no
   * cap. OPTIONAL — bounds an offline pass's work without changing the default.
   */
  maxLinks?: number;
}

/** The default intent-similarity floor a route pair clears before it earns an internal link. */
export const DEFAULT_LINK_SIMILARITY = 0.3;
/** The default per-endpoint accrued-demand floor a route pair clears before it earns a link. */
export const DEFAULT_LINK_DEMAND = 1;

export interface ProposeIaLinkingOptions {
  /** co-demand floors (default similarity {@link DEFAULT_LINK_SIMILARITY} / demand {@link DEFAULT_LINK_DEMAND}). */
  threshold?: IaLinkingThreshold;
  /**
   * The optional MODEL-DRIVEN backend (M1, realized): when supplied, the co-demand candidate links are
   * additionally scored by the model and those below {@link ProposeIaLinkingOptions.minModelScore} are
   * dropped before gating (a SEMANTIC link judge over token co-demand). Absent ⇒ the deterministic
   * co-demand floor runs alone (the creds-free default). The model only NARROWS the floor's candidates.
   */
  model?: ShapeModelBackend;
  /** the model-score floor a candidate link clears when {@link ProposeIaLinkingOptions.model} is set (default 0.5). */
  minModelScore?: number;
}

/** Clamp a similarity floor into [0,1], defaulting to `fallback`. */
function clampSimilarity(value: number | undefined, fallback: number): number {
  if (!Number.isFinite(value as number)) return fallback;
  return Math.min(1, Math.max(0, value as number));
}

/** Clamp a demand floor to a finite non-negative number, defaulting to `fallback`. */
function clampDemand(value: number | undefined, fallback: number): number {
  return Number.isFinite(value as number) ? Math.max(0, value as number) : fallback;
}

/**
 * Score every active route's accrued DEMAND against the ledger: a route earns the summed count of
 * every ledger entry whose (normalized) intent is token-similar to it (>= the similarity floor). The
 * deterministic, model-free stand-in for "how much of the observed demand this route serves".
 */
function accruedDemand(
  routes: readonly RouteManifestEntry[],
  ledger: DemandLedger,
  minSimilarity: number,
): Map<string, number> {
  const demand = new Map<string, number>();
  for (const route of routes) {
    const intent = normalizeIntent(route.intent);
    let total = 0;
    for (const entry of ledger.entries ?? []) {
      const count = Number.isFinite(entry.count) ? Math.max(0, entry.count) : 0;
      if (count === 0) continue;
      if (jaccardSimilarity(intent, normalizeIntent(entry.intent)) >= minSimilarity) {
        total += count;
      }
    }
    demand.set(route.url, total);
  }
  return demand;
}

/**
 * Build a {@link RouteProposal}-shaped gate input for an EXISTING route so the link change can be
 * gated (preview + evals) on the SAME machinery route creation uses. It re-states the existing
 * route's four invariants verbatim (no new URL, no new fact); the gate reads only `sourceCluster.weight`
 * on its degraded-gap branch, which an IA-link tweak never hits (it asserts no facts).
 */
function gateInputForRoute(entry: RouteManifestEntry, weight: number) {
  return {
    url: entry.url,
    intent: entry.intent,
    groundingQuery: entry.groundingQuery,
    layout: entry.layout,
    sourceCluster: { candidateIntent: entry.intent, members: [], weight },
  };
}

/**
 * Propose IA-linking shape changes from the DEMAND ROLLUP + the existing IA. For each pair of ACTIVE
 * routes whose intents are co-demanded (token-similar AND both carrying accrued demand above the
 * floors), gate an `ia-linking` {@link ShapeChange} proposing an internal link between them.
 *
 * Pairs are walked STRONGEST-CO-DEMAND-FIRST (sum of the two endpoints' accrued demand, then their
 * similarity), so the heaviest co-demand is linked first. Only ADMITTED gate results yield a change
 * (a preview/eval failure rejects, exactly like route creation, FR-009); rejected proposals are
 * dropped. A link tweak asserts no facts, so there is no thin-page risk — it never degrades to a gap.
 *
 * Creds-free + deterministic: the inputs are the ledger, the manifest, the numeric floors, and the
 * injected gate seams (preview + evals). No model is consulted (FR-012, §14). Returns the admitted
 * links in strongest-first order.
 *
 * @param ledger   the demand rollup (the `.ever/demand/` ledger — co-demand provenance)
 * @param manifest the current route manifest (only ACTIVE routes are link endpoints)
 * @param gate     the gate seams (preview + evals + resolved config) the change is gated through
 * @param options  the co-demand floors (default similarity 0.3 / demand 1)
 */
export async function proposeIaLinking(
  ledger: DemandLedger,
  manifest: RouteManifest,
  gate: GateDeps,
  options: ProposeIaLinkingOptions = {},
): Promise<ShapeChange[]> {
  const minSimilarity = clampSimilarity(options.threshold?.minSimilarity, DEFAULT_LINK_SIMILARITY);
  const minDemand = clampDemand(options.threshold?.minDemand, DEFAULT_LINK_DEMAND);

  const routes = activeRoutes(manifest);
  const demand = accruedDemand(routes, ledger, minSimilarity);

  // Enumerate every unordered active-route pair (i < j) that clears the co-demand floors. The
  // similarity is over the routes' OWN intents (the IA), demand-confirmed by the ledger above.
  const candidates: Array<{
    from: RouteManifestEntry;
    to: RouteManifestEntry;
    fromDemand: number;
    toDemand: number;
    similarity: number;
    coDemand: number;
  }> = [];
  for (let i = 0; i < routes.length; i += 1) {
    for (let j = i + 1; j < routes.length; j += 1) {
      const a = routes[i]!;
      const b = routes[j]!;
      const fromDemand = demand.get(a.url) ?? 0;
      const toDemand = demand.get(b.url) ?? 0;
      if (fromDemand < minDemand || toDemand < minDemand) continue; // an endpoint with no demand.
      const similarity = jaccardSimilarity(
        normalizeIntent(a.intent),
        normalizeIntent(b.intent),
      );
      if (similarity < minSimilarity) continue; // not co-demanded — leave them unlinked.
      candidates.push({
        from: a,
        to: b,
        fromDemand,
        toDemand,
        similarity,
        // Co-demand strength: the demand both endpoints carry, scaled by how alike they are.
        coDemand: (fromDemand + toDemand) * similarity,
      });
    }
  }

  // Strongest co-demand first; ties broken by similarity then a stable URL order (deterministic).
  candidates.sort(
    (x, y) =>
      y.coDemand - x.coDemand ||
      y.similarity - x.similarity ||
      (x.from.url < y.from.url ? -1 : x.from.url > y.from.url ? 1 : 0) ||
      (x.to.url < y.to.url ? -1 : x.to.url > y.to.url ? 1 : 0),
  );

  const maxLinks = options.threshold?.maxLinks;
  const capped =
    Number.isFinite(maxLinks as number) && (maxLinks as number) >= 0
      ? candidates.slice(0, Math.floor(maxLinks as number))
      : candidates;

  // M1 (realized): when a model backend is injected, score each co-demand candidate as a SEMANTIC
  // link judgement and drop those below the floor BEFORE gating (the model only narrows the floor's
  // set). With no model this is the identity — the deterministic co-demand order is preserved.
  const modelled = await filterByShapeModel(
    capped.map((cand) => ({
      candidate: {
        dimension: 'ia-linking' as const,
        url: cand.from.url,
        proposal: gateInputForRoute(cand.from, cand.coDemand),
      },
      value: cand,
    })),
    options.model,
    options.minModelScore,
  );

  const changes: ShapeChange[] = [];
  for (const cand of modelled) {
    // Gate the link on the SOURCE route (the page the new link is added to) — assert no facts. Both
    // endpoints come from `activeRoutes`, so a proposed link can never dangle into a dead URL (§14 IA).
    const proposal = gateInputForRoute(cand.from, cand.coDemand);
    const result = await gateProposal(proposal, gate, 'ia-linking');
    if (result.decision !== 'admit') continue; // a preview/eval failure rejects the link (FR-009).

    const linkProposal: IaLinkingProposal = {
      fromUrl: cand.from.url,
      toUrl: cand.to.url,
      coDemand: cand.coDemand,
      evidence: {
        fromDemand: cand.fromDemand,
        toDemand: cand.toDemand,
        similarity: cand.similarity,
      },
    };
    changes.push(asShapeChange('ia-linking', linkProposal, result));
  }

  return changes;
}
