/**
 * @ever-zero/plugin-self-building — the COMPOSITION shape proposer (§14, FR-012): re-select / re-order the
 * sections a page carries, driven by SECTION REUSE across the existing IA — no model needed.
 *
 * §14 names page composition (which sections a page carries and in what order) as a flexible shape
 * dimension. The RICH version draws on §9.2 kit/section analysis with a model; that is now REALIZED as
 * an opt-in, creds-gated {@link ShapeModelBackend} (CON-001 — consumed, not vendored) that scores each
 * section-reuse candidate and drops the below-floor ones before gating. This module is the
 * deterministic, creds-free FLOOR the model narrows: it reads the existing IA (the
 * route manifest layouts) and proposes REUSING a section (island) that is already COMMON within a kit
 * on the routes of that kit that are MISSING it — the model-free stand-in for "this section earns its
 * place across the site, so the pages without it are the odd ones out".
 *
 * "Section reuse" with no model: within each kit family, count how many active routes carry each
 * island. A section carried by a MAJORITY of a kit's routes (>= the reuse floor, default half) is a
 * reuse candidate; every route in that kit missing it gets a proposal to ADD it (composition is additive —
 * we never propose removing a section the loop didn't add). Proposals are walked by reuse strength
 * (how dominant the section is) so the most-established sections propagate first.
 *
 * Each proposal is wrapped exactly like every other shape change: it is GATED (preview + the four
 * evals) and returned as a typed {@link ShapeChange} on the `composition` dimension — preview-rendered
 * + reversible like any other (FR-012/013). It ASSERTS NO FACTS: it only re-composes an EXISTING
 * route from sections ALREADY in use elsewhere on the site (shape, not truth — Principle 5, FR-013);
 * the route's grounding query is unchanged.
 *
 * Creds-free + deterministic (NFR-006): the only inputs are the manifest, a numeric reuse floor, and
 * the injected gate seams (preview + evals). No model, no network, no DB.
 */

import type { RouteManifest, RouteManifestEntry, ShapeChange } from '../contracts.js';
import { gateProposal, type GateDeps } from '../gate/gate.js';
import { activeRoutes } from '../manifest/route-manifest.js';
import { asShapeChange, filterByShapeModel, type ShapeModelBackend } from './propose-shape.js';

/**
 * The dimension-specific PROPOSAL payload a `composition` {@link ShapeChange} carries. Describes ADDING
 * one already-common section to one EXISTING route — never a new URL, never a fact (FR-013).
 */
export interface CompositionProposal {
  /** the existing route whose composition this change re-selects. */
  url: string;
  /** the kit the route (and the reused section) belong to. */
  kit: string;
  /** the section (island) being added — already in common use across this kit (reuse, not invention). */
  addSection: string;
  /** the islands the route would carry AFTER the change (its current islands + the reused section). */
  islands: string[];
  /** the reuse evidence: how many of the kit's routes already carry the section, of how many total. */
  evidence: { carriedBy: number; ofRoutes: number; reuseRatio: number };
}

/** Thresholds the section-reuse composition proposer clears before proposing a section add. */
export interface CompositionThreshold {
  /**
   * The fraction of a kit's routes that must ALREADY carry a section before it counts as "common"
   * enough to propagate to the rest of the kit. Default {@link DEFAULT_REUSE_RATIO} (0.5) — at least
   * half the kit. In (0,1]; a higher floor only reuses near-universal sections.
   */
  minReuseRatio?: number;
  /**
   * The minimum number of routes a kit must have before reuse is considered at all (a 1-route kit has
   * no "common" section). Default {@link DEFAULT_MIN_KIT_ROUTES} (2).
   */
  minKitRoutes?: number;
}

/** The default reuse fraction a section clears (at least half a kit's routes) to propagate. */
export const DEFAULT_REUSE_RATIO = 0.5;
/** The default minimum routes a kit needs before section reuse is considered. */
export const DEFAULT_MIN_KIT_ROUTES = 2;

/** Clamp a reuse ratio into (0,1], defaulting to `fallback`. */
function clampRatio(value: number | undefined, fallback: number): number {
  if (!Number.isFinite(value as number)) return fallback;
  return Math.min(1, Math.max(Number.EPSILON, value as number));
}

/** Clamp a min-route count to a finite integer >= 1, defaulting to `fallback`. */
function clampMinRoutes(value: number | undefined, fallback: number): number {
  return Number.isFinite(value as number) ? Math.max(1, Math.floor(value as number)) : fallback;
}

/** The deduped islands an entry carries (a malformed/missing layout yields an empty section set). */
function islandsOf(entry: RouteManifestEntry): string[] {
  const islands = entry.layout?.islands;
  if (!Array.isArray(islands)) return [];
  return [...new Set(islands.filter((s) => typeof s === 'string' && s.length > 0))];
}

/**
 * Build a {@link RouteProposal}-shaped gate input for an EXISTING route, carrying its PROPOSED layout
 * (the reused section folded in) so the gate previews the recomposed page. It asserts no facts — the
 * url/intent/groundingQuery are verbatim; only the layout's island list changes (shape, FR-013).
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
 * Propose composition shape changes from the existing IA. Within each kit family, a section already
 * carried by a majority (>= the reuse floor, default half) of that kit's active routes is a reuse
 * candidate; for each route in the kit MISSING it, gate a `composition` {@link ShapeChange} that ADDS it.
 *
 * Proposals are walked by reuse strength (the dominance of the section), then a stable URL order, so
 * the most-established sections propagate first and the output is deterministic. Only ADMITTED gate
 * results yield a change (a preview/eval failure rejects, FR-009); rejected proposals are dropped. A
 * composition tweak asserts no facts, so it never degrades to a content gap.
 *
 * Creds-free + deterministic: the inputs are the manifest, the numeric reuse floor, and the injected
 * gate seams (preview + evals). No model is consulted (FR-012, §14). Returns the admitted changes in
 * strongest-reuse-first order.
 *
 * @param manifest the current route manifest (only ACTIVE routes participate)
 * @param gate     the gate seams (preview + evals + resolved config) the change is gated through
 * @param options  the reuse floors (default ratio 0.5 / min kit routes 2) + the optional model backend
 */
export async function proposeComposition(
  manifest: RouteManifest,
  gate: GateDeps,
  options: {
    threshold?: CompositionThreshold;
    /**
     * The optional MODEL-DRIVEN backend (M1, realized): when supplied, section-reuse candidates are
     * additionally scored by the model and those below `minModelScore` are dropped before gating.
     * Absent ⇒ the deterministic section-reuse floor runs alone (the creds-free default).
     */
    model?: ShapeModelBackend;
    /** the model-score floor a candidate clears when `model` is set (default 0.5). */
    minModelScore?: number;
  } = {},
): Promise<ShapeChange[]> {
  const minReuseRatio = clampRatio(options.threshold?.minReuseRatio, DEFAULT_REUSE_RATIO);
  const minKitRoutes = clampMinRoutes(options.threshold?.minKitRoutes, DEFAULT_MIN_KIT_ROUTES);

  // Group active routes by kit. A route with no kit is grouped under '' and only reuses within '' .
  const byKit = new Map<string, RouteManifestEntry[]>();
  for (const route of activeRoutes(manifest)) {
    const kit = route.layout?.kit ?? '';
    const group = byKit.get(kit);
    if (group) group.push(route);
    else byKit.set(kit, [route]);
  }

  type Candidate = {
    entry: RouteManifestEntry;
    kit: string;
    section: string;
    nextIslands: string[];
    carriedBy: number;
    ofRoutes: number;
    reuseRatio: number;
  };
  const candidates: Candidate[] = [];

  for (const [kit, routes] of byKit) {
    if (routes.length < minKitRoutes) continue; // too small a family to have a "common" section.

    // Count how many of the kit's routes carry each section.
    const carriedBy = new Map<string, number>();
    const islandsByUrl = new Map<string, string[]>();
    for (const route of routes) {
      const islands = islandsOf(route);
      islandsByUrl.set(route.url, islands);
      for (const section of islands) {
        carriedBy.set(section, (carriedBy.get(section) ?? 0) + 1);
      }
    }

    for (const route of routes) {
      const have = new Set(islandsByUrl.get(route.url) ?? []);
      for (const [section, count] of carriedBy) {
        if (have.has(section)) continue; // already carries it — nothing to reuse here.
        const reuseRatio = count / routes.length;
        if (reuseRatio < minReuseRatio) continue; // not common enough across the kit to propagate.
        candidates.push({
          entry: route,
          kit,
          section,
          nextIslands: [...(islandsByUrl.get(route.url) ?? []), section],
          carriedBy: count,
          ofRoutes: routes.length,
          reuseRatio,
        });
      }
    }
  }

  // Strongest reuse first; ties broken by section name then URL (deterministic, NFR-006).
  candidates.sort(
    (x, y) =>
      y.reuseRatio - x.reuseRatio ||
      (x.section < y.section ? -1 : x.section > y.section ? 1 : 0) ||
      (x.entry.url < y.entry.url ? -1 : x.entry.url > y.entry.url ? 1 : 0),
  );

  // M1 (realized): an injected model backend scores each section-reuse candidate and drops those below
  // the floor BEFORE gating (the model only narrows the floor's set). No model ⇒ the identity.
  const modelled = await filterByShapeModel(
    candidates.map((cand) => ({
      candidate: {
        dimension: 'composition' as const,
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
    const result = await gateProposal(proposal, gate, 'composition');
    if (result.decision !== 'admit') continue; // a preview/eval failure rejects the tweak (FR-009).

    const compositionProposal: CompositionProposal = {
      url: cand.entry.url,
      kit: cand.kit,
      addSection: cand.section,
      islands: cand.nextIslands,
      evidence: { carriedBy: cand.carriedBy, ofRoutes: cand.ofRoutes, reuseRatio: cand.reuseRatio },
    };
    changes.push(asShapeChange('composition', compositionProposal, result));
  }

  return changes;
}
