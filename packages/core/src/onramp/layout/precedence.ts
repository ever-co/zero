/**
 * @ever-zero/core · onramp/layout/precedence.ts — the PURE per-concept precedence rule + the pure
 * decision record (036-agent-layout-recognition; data-model §6 precedence + research Decision 5/10).
 *
 * NATIVE spec => GENERIC phrasing only. The precedence per concept is the LOAD-BEARING invariant:
 *   `ever.yml layout:` (config) > `.ever/` (dotever) > the single present convention (detected) >
 *   the `.ever/` default path (default). With >=3 conventions present the 'detected'/'single
 *   present' tier is unreachable (`.ever/` wins absent an override).
 *
 * The decision record (`LayoutDecision`) + the projected `ever.layout.binding` event are PURE data
 * in @ever-zero/core; the ACTUAL `obs.emit` on the existing `ObservabilityPoint` happens at the kernel
 * layer (core only type-imports @ever-zero/plugin and cannot runtime-import the point).
 *
 * PURE — no `node:fs` / `node:path`; operates only on already-gathered candidate `Location`s the
 * IO-bound recognizer (in @ever-zero/kernel) hands in.
 *
 * FR/CON: FR-007/FR-008 (precedence + the >=3 rule), FR-014 (per-concept recognition), NFR-007
 *   (logged decision), NFR-002 (deterministic, side-effect-free).
 *
 * [NEEDS CLARIFICATION] (NFR-007/T048 — route to Governance): the LOG / EVENT SURFACE is pinned to
 * the proposed default — this module produces the PURE decision record (`LayoutDecision`) and the
 * projected `ever.layout.binding` event shape, and the kernel emits one event per bound concept on
 * the EXISTING `ObservabilityPoint` (no new telemetry channel). The exact event field set + the
 * `0 why layout` rendering are owned downstream (CLI features) and OUT OF SCOPE here; the
 * reuse-the-existing-point default is implemented.
 */

import type {
  Concept,
  Location,
  LayoutBinding,
  LayoutDecision,
  LayoutBindingEvent,
  ChosenTier,
  LocationSource,
} from "./types.js";
import { conceptDefaultPath } from "./conventions.js";

/**
 * Map a candidate `Location` to its precedence tier (`LocationSource`). The `.ever/` (`ever`)
 * convention is tier-2 `dotever`; any other present convention is tier-3 `detected`; an explicit
 * override is tier-1 `config`; a synthesized greenfield path is tier-4 `default`.
 */
function tierOf(loc: Location): LocationSource {
  if (loc.source === "override") return "config";
  if (loc.source === "default") return "default";
  return loc.convention === "ever" ? "dotever" : "detected";
}

/** Precedence rank — LOWER wins. config(0) > dotever(1) > detected(2) > default(3). */
const TIER_RANK: { readonly [S in LocationSource]: number } = {
  config: 0,
  dotever: 1,
  detected: 2,
  default: 3,
};

/**
 * Deterministic candidate sort: by precedence tier (config < dotever < detected < default), then
 * by path lexicographically as a stable tie-break — so the result never depends on scan order.
 */
function sortCandidates(candidates: readonly Location[]): Location[] {
  return [...candidates].sort((a, b) => {
    const ra = TIER_RANK[tierOf(a)];
    const rb = TIER_RANK[tierOf(b)];
    if (ra !== rb) return ra - rb;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });
}

/** A human-readable why-string for a winning location (raw material for logging + `0 why`). */
function reasonFor(winner: Location, source: LocationSource, considered: number): string {
  switch (source) {
    case "config":
      return `ever.yml layout: override -> ${winner.path}`;
    case "dotever":
      return considered > 1
        ? `.ever/ present wins over ${considered - 1} other convention(s)`
        : `.ever/ present`;
    case "detected":
      return `single present convention (${winner.convention}) -> ${winner.path}`;
    case "default":
      return `greenfield .ever/ default -> ${winner.path}`;
  }
}

/**
 * Reduce a concept's candidate `Location`s to the single precedence-chosen `LayoutBinding`
 * (config > dotever > detected > default). When NO candidate is present, fall back to the concept's
 * `.ever/` default path (tier-4 `default`); if the concept has no native `.ever/` default, there is
 * nothing to bind and the result is `undefined`.
 */
export function applyPrecedence(
  concept: Concept,
  root: string,
  candidates: readonly Location[],
): LayoutBinding | undefined {
  const sorted = sortCandidates(candidates);
  const winner = sorted[0];
  if (winner !== undefined) {
    const source = tierOf(winner);
    return Object.freeze({
      concept,
      root,
      convention: winner.convention,
      paths: Object.freeze([winner.path]) as readonly string[],
      source,
      reason: reasonFor(winner, source, sorted.length),
    });
  }
  // Tier 4 — greenfield fallback to the `.ever/` default path, if the concept has one.
  const fallback = conceptDefaultPath(concept);
  if (fallback === undefined) return undefined;
  return Object.freeze({
    concept,
    root,
    convention: "ever",
    paths: Object.freeze([fallback]) as readonly string[],
    source: "default",
    reason: reasonFor({ convention: "ever", path: fallback, source: "default" }, "default", 0),
  });
}

/** Map a `LocationSource` to the audience-facing `ChosenTier` (what `0 why layout` prints). */
function chosenTierFor(binding: LayoutBinding): ChosenTier {
  switch (binding.source) {
    case "config":
      return "override";
    case "dotever":
      return "dotever";
    case "detected":
      // 'detected' surfaces the winning convention name (repo-root | filesystem).
      return binding.convention === "filesystem" ? "filesystem" : "repo-root";
    case "default":
      return "default-empty";
  }
}

/**
 * Produce the structured per-concept `LayoutDecision` (chosen tier + winning location(s) + every
 * candidate considered). PURE data — backs both the boot trace and `0 why layout` (one source, two
 * audiences). When the concept resolves to a greenfield default the winning location is synthesized
 * from the `.ever/` default path.
 */
export function decideConcept(
  concept: Concept,
  root: string,
  candidates: readonly Location[],
): LayoutDecision {
  const binding = applyPrecedence(concept, root, candidates);
  const considered = sortCandidates(candidates);
  if (binding === undefined) {
    return Object.freeze({
      concept,
      chosen: "default-empty",
      locations: Object.freeze([]) as readonly Location[],
      considered: Object.freeze(considered) as readonly Location[],
    });
  }
  const winningSource: Location["source"] =
    binding.source === "config" ? "override" : binding.source === "default" ? "default" : "detected";
  const locations: readonly Location[] = binding.paths.map((path) =>
    Object.freeze({ convention: binding.convention, path, source: winningSource }),
  );
  return Object.freeze({
    concept,
    chosen: chosenTierFor(binding),
    locations: Object.freeze(locations) as readonly Location[],
    considered: Object.freeze(considered) as readonly Location[],
  });
}

/**
 * Project a chosen `LayoutBinding` (+ the full candidate list) into the existing
 * `ever.layout.binding` event shape. PURE data — the kernel passes this to the existing
 * `ObservabilityPoint.emit`; no new telemetry channel is introduced and no @ever-zero/plugin runtime
 * import is dragged into IO-free core. `alternatives` are the non-chosen candidate paths.
 */
export function bindingEvent(
  binding: LayoutBinding,
  considered: readonly Location[],
): LayoutBindingEvent {
  const chosenPaths = new Set(binding.paths);
  const alternatives = considered.map((l) => l.path).filter((p) => !chosenPaths.has(p));
  return Object.freeze({
    name: "ever.layout.binding",
    concept: binding.concept,
    convention: binding.convention,
    path: binding.paths[0],
    source: binding.source,
    alternatives: Object.freeze(alternatives) as readonly string[],
    overridden: binding.source === "config",
  });
}
