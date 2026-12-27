/**
 * @ever-zero/core · onramp/layout/merge.ts — the PURE union/dual-binding merge
 * (036-agent-layout-recognition; data-model §6 union semantics + research Decision 6).
 *
 * NATIVE spec => GENERIC phrasing only. EXCLUSIVE concepts (instructions/memory/tools/agents/
 * hooks/workflows/channels/schedules) take the single precedence winner (see `applyPrecedence`);
 * UNION-capable concepts (skills/knowledge ONLY) read ALL present locations into ONE binding,
 * `.ever/`-first, paths deduped. The `memory` dual binding stays EXCLUSIVE (one write-root); only
 * the two set-shaped, dedup-able, read-only-grounded concepts union.
 *
 * PURE — no `node:fs` / `node:path`; operates only on already-gathered candidate `Location`s. The
 * normalization of a raw `LayoutValue` into `Location`s is performed before merge runs.
 *
 * FR/CON: FR-005 (per-concept dual/union recognition), NFR-002/NFR-003 (deterministic,
 *   side-effect-free).
 *
 * [NEEDS CLARIFICATION] (T013/T048 — route to Governance): the SAME-NAME COLLISION rule across a
 * union (e.g. `.ever/skills/shared/SKILL.md` AND root `skills/shared/SKILL.md` with the SAME id) is
 * pinned to the proposed default — this PURE merge dedupes at the FOLDER-PATH level only and lists
 * `.ever/`-first, so the higher-precedence (`.ever/`-first) source SHADOWS a same-id entry while a
 * DISTINCT id from either root unions in. The per-ID shadow-vs-error policy at the consumer (skill
 * loader) is the open governance question; the `.ever/`-first shadow default is implemented here.
 */

import type { Concept, Location, LayoutBinding, LocationSource } from "./types.js";

/**
 * Order the candidate locations for a union: an explicit override list preserves the AUTHOR's order
 * (the override is authoritative); otherwise `.ever/` (the `ever` convention) is listed first and
 * the other conventions follow in a stable order. Duplicate paths dedupe (a folder listed once).
 */
function orderUnion(candidates: readonly Location[]): Location[] {
  const isOverride = candidates.some((c) => c.source === "override");
  const ordered = isOverride
    ? [...candidates] // author order is authoritative
    : [...candidates].sort((a, b) => {
        const ra = a.convention === "ever" ? 0 : 1;
        const rb = b.convention === "ever" ? 0 : 1;
        if (ra !== rb) return ra - rb;
        return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
      });
  const seen = new Set<string>();
  const out: Location[] = [];
  for (const loc of ordered) {
    if (seen.has(loc.path)) continue;
    seen.add(loc.path);
    out.push(loc);
  }
  return out;
}

/** The merged binding's `source` tier: a config override > .ever/ present > a single detected one. */
function mergedSource(winner: Location): LocationSource {
  if (winner.source === "override") return "config";
  if (winner.source === "default") return "default";
  return winner.convention === "ever" ? "dotever" : "detected";
}

/**
 * Merge a union-capable concept's candidate `Location`s into ONE dual/multi `LayoutBinding`
 * (`.ever/`-first, paths deduped; `paths.length > 1` is dual recognition). The winning convention
 * + source are taken from the highest-precedence location (the first after ordering). Throws on an
 * empty candidate list — a union must have at least one location.
 */
export function mergeUnion(
  concept: Concept,
  root: string,
  candidates: readonly Location[],
): LayoutBinding {
  const ordered = orderUnion(candidates);
  const winner = ordered[0];
  if (winner === undefined) {
    throw new Error(`036 mergeUnion: '${concept}' has no candidate locations to merge.`);
  }
  const source = mergedSource(winner);
  const paths = ordered.map((l) => l.path);
  const reason =
    paths.length > 1
      ? `union: read ${paths.length} locations, ${winner.convention}-first (${paths.join(", ")})`
      : `single location (${winner.convention}) -> ${winner.path}`;
  return Object.freeze({
    concept,
    root,
    convention: winner.convention,
    paths: Object.freeze(paths) as readonly string[],
    source,
    reason,
  });
}
