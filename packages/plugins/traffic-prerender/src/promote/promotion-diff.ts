/**
 * Cross-cycle promotion DIFF (§76.6, FR-008/NFR-004, data-model.md §8) — the reviewer-facing
 * "what entered/left the baked head" list.
 *
 * FR-008 requires every build/warm to REFRESH the head from the then-current summary: a route whose
 * demand rose is PROMOTED into the head, one whose demand fell is DEMOTED out — with no hand-edited
 * list. The promotion itself is the runtime's job (rank → select). This module names the DELTA between
 * two cycles' heads as a `PromotionEvent[]` — exactly the diff a reviewer reads in `git log
 * .ever/traffic/` (FR-004, NFR-004). It is pure DATA over two head lists; it computes nothing about
 * demand itself, only the set difference + the rank movement.
 *
 * Grounding: §76.6, FR-008, NFR-004/008, data-model.md §8 (PromotionEvent). Nothing invented.
 */

import type { PrebakeTarget } from "@ever-zero/runtime";

/** A route entering (rose hot) or leaving (went cold) the baked head at a build/warm boundary (§8 §76.6). */
export interface PromotionEvent {
  /** The stable route path that moved across the head boundary. */
  route: string;
  /** `promote` = now in the head (was not); `demote` = left the head (was in it). */
  kind: "promote" | "demote";
  /** The route's 0-based rank in the PREVIOUS head, if it was in it. */
  fromRank?: number;
  /** The route's 0-based rank in the NEXT head, if it is in it. */
  toRank?: number;
  /** Why it moved: demand rose/fell, the content was removed, or a cold-start seed pre-warmed it. */
  reason: "demand-rose" | "demand-fell" | "content-removed" | "seed";
}

/** Options for {@link diffHeads} — the manifest lets a demote be attributed to removed content. */
export interface DiffHeadsOptions {
  /**
   * The route patterns still present in the CURRENT manifest. When a demoted route is NOT in this set,
   * the demote is attributed to `content-removed` (the route no longer exists) rather than `demand-fell`
   * (the "phantom routes" edge case — a removed route leaving the head is a content change, not a
   * demand change). Optional: absent ⇒ every demote is `demand-fell`.
   */
  manifestRoutes?: Iterable<string>;
  /**
   * The routes that were pre-warmed from a cold-start SEED (research D3). A promote of a seeded route on
   * an otherwise-empty cycle is attributed to `seed`, not `demand-rose`. Optional.
   */
  seededRoutes?: Iterable<string>;
}

/** Build a `route → 0-based rank` index from an ordered head list. */
function rankIndex(head: readonly PrebakeTarget[]): Map<string, number> {
  const index = new Map<string, number>();
  head.forEach((t, i) => {
    if (!index.has(t.route)) index.set(t.route, i);
  });
  return index;
}

/**
 * Diff two ordered prebake heads into the `PromotionEvent[]` that moved between them (FR-008).
 *
 * A route in `next` but not `prev` ⇒ `promote` (`reason: 'seed'` if it was seeded, else `demand-rose`).
 * A route in `prev` but not `next` ⇒ `demote` (`reason: 'content-removed'` when it is no longer in the
 * manifest, else `demand-fell`). Routes in BOTH heads do not emit an event (they stayed baked — a
 * rank change within the head is not a promote/demote). Events are returned in a stable order: promotes
 * first (by `toRank`), then demotes (by `fromRank`), so the reviewer list is deterministic/diffable.
 *
 * @param prev the previous cycle's ordered head (the prior baked set)
 * @param next the next cycle's ordered head (the refreshed baked set)
 * @param options manifest (for content-removed attribution) + seeded routes (for seed attribution)
 */
export function diffHeads(
  prev: readonly PrebakeTarget[],
  next: readonly PrebakeTarget[],
  options: DiffHeadsOptions = {},
): PromotionEvent[] {
  const prevRanks = rankIndex(prev);
  const nextRanks = rankIndex(next);
  const manifest = options.manifestRoutes ? new Set(options.manifestRoutes) : null;
  const seeded = options.seededRoutes ? new Set(options.seededRoutes) : null;

  const promotes: PromotionEvent[] = [];
  const demotes: PromotionEvent[] = [];

  // Promotes: in next, not in prev.
  for (const [route, toRank] of nextRanks) {
    if (prevRanks.has(route)) continue;
    promotes.push({
      route,
      kind: "promote",
      toRank,
      reason: seeded?.has(route) ? "seed" : "demand-rose",
    });
  }

  // Demotes: in prev, not in next.
  for (const [route, fromRank] of prevRanks) {
    if (nextRanks.has(route)) continue;
    // A route that left the head because it no longer exists is `content-removed`; otherwise demand fell.
    const removed = manifest !== null && !manifest.has(route);
    demotes.push({
      route,
      kind: "demote",
      fromRank,
      reason: removed ? "content-removed" : "demand-fell",
    });
  }

  // Stable, diffable order: promotes by ascending toRank, then demotes by ascending fromRank.
  promotes.sort((a, b) => (a.toRank ?? 0) - (b.toRank ?? 0) || a.route.localeCompare(b.route));
  demotes.sort((a, b) => (a.fromRank ?? 0) - (b.fromRank ?? 0) || a.route.localeCompare(b.route));
  return [...promotes, ...demotes];
}
