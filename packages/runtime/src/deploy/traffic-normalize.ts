/**
 * Host-analytics NORMALISER (§8.1, FR-013, NFR-007) — the runtime-owned merge of optional host
 * analytics into the committed in-repo traffic artifact.
 *
 * A deploy-layer `TrafficIngestAdapter` (e.g. `deploy-cloudflare`'s `cf-zone-analytics`) reads a host's
 * richer native analytics and emits NORMALISED PARTIAL ROWS — only the demand/recency the host can
 * attest to. This module is the runtime-owned step the adapters delegate to (honouring the
 * `deploy-cloudflare` `TODO(M3)`): it folds those partial rows into the COMMITTED `TrafficArtifact` so
 * downstream prebake logic is IDENTICAL regardless of source (FR-013). The runtime keeps AUTHORITY:
 *   - the committed in-repo log is the base; host rows only ADD demand and ADVANCE recency;
 *   - Ever Zero-internal fields the host cannot know (`tierHits`, `generationCostMs`) are NEVER fabricated
 *     from host data — they are carried from the committed artifact untouched (NFR-007);
 *   - a row is treated as DATA, never executed; no host string is ever run (NFR-007).
 *
 * Because the host contributes only demand + recency and the runtime owns the merge, a `request-log`
 * artifact and an equivalent host-normalised one produce a BYTE-IDENTICAL ranking + head (NFR-005) —
 * the source-parity invariant the prebake decision depends on.
 *
 * Grounding: §8.1, FR-010/013, NFR-005/007; deploy-cloudflare/src/zone-analytics.ts TODO(M3),
 * docs/specs/012-traffic-prerender spec T043. Nothing invented.
 */

import { TRAFFIC_ARTIFACT_VERSION } from "../traffic/rollup.js";
import type { RouteDemand, TrafficArtifact } from "../types.js";

/**
 * The minimal host-row shape the normaliser reads — the DEMAND + RECENCY a host can attest to. This
 * is the structural intersection of the deploy layer's `Partial<TrafficRow>` (`@ever-zero/core`
 * `deploy-target.ts`: `{ route, demand, recency, ... }`): a route plus its host-observed demand count
 * and (optional) recency. Ever Zero-internal fields (`tierHits`/`genCost`) are intentionally NOT read here.
 */
export interface HostAnalyticsRow {
  /** The stable route path the host observed (required to merge; a row without it is dropped). */
  route?: string;
  /** The host-observed request count for the route (added to the committed demand). */
  demand?: number;
  /** The host-observed recency as an epoch-ms timestamp (advances `lastSeen` if newer). */
  recency?: number;
}

/** Options for {@link normalizeHostAnalytics}. */
export interface NormalizeHostAnalyticsOptions {
  /**
   * How to combine a host's demand count with the committed `requestCount` for the same route.
   *  - `"max"` (default): take the larger — the host and the in-repo log are two VIEWS of the same
   *    traffic, not additive streams, so the more-complete count wins (avoids double-counting).
   *  - `"add"`: sum them — for a host source that is DISJOINT from the in-repo log.
   */
  demandMerge?: "max" | "add";
  /** Override the artifact `generatedAt`/`version` stamp (tests/reproducibility). */
  generatedAt?: string;
  version?: string;
}

/** Coerce a value to a finite non-negative integer count, else 0. */
function toCount(n: unknown): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

/** A fresh, zero-demand `RouteDemand` row for a host-only route (no committed counterpart). */
function emptyRow(route: string): RouteDemand {
  return {
    route,
    requestCount: 0,
    lastSeen: new Date(0).toISOString(),
    tierHits: {},
    generationCostMs: 0,
  };
}

/**
 * Fold host-analytics partial rows into the committed `TrafficArtifact`, returning a NEW artifact (the
 * input is never mutated). The runtime owns the merge: host rows add demand + advance recency only;
 * Ever Zero-internal fields are carried from the committed artifact untouched (NFR-007). The output routes
 * are sorted by route path so the result stays stable/diffable (§8.1), exactly like `rollup()`.
 *
 * A host row WITHOUT a `route` is dropped (nothing to merge). A host row for a route NOT in the
 * committed artifact creates a fresh zero-internal row carrying only the host's demand/recency — so a
 * genuinely host-only-known route still ranks, but with no fabricated Ever Zero internals.
 *
 * @param hostRows the normalised partial rows a `TrafficIngestAdapter.ingest()` returned
 * @param committed the committed in-repo `TrafficArtifact` (the authority + the base)
 * @param options demand-merge strategy + version/timestamp overrides
 */
export function normalizeHostAnalytics(
  hostRows: ReadonlyArray<HostAnalyticsRow>,
  committed: TrafficArtifact,
  options: NormalizeHostAnalyticsOptions = {},
): TrafficArtifact {
  const demandMerge = options.demandMerge ?? "max";

  // Start from a deep-enough copy of the committed rows (the authority); host rows only enrich these.
  const byRoute = new Map<string, RouteDemand>();
  for (const row of committed.routes) {
    byRoute.set(row.route, { ...row, tierHits: { ...row.tierHits } });
  }

  for (const hostRow of hostRows) {
    const route = hostRow.route;
    if (typeof route !== "string" || route.length === 0) continue; // nothing to merge

    const existing = byRoute.get(route) ?? emptyRow(route);
    const hostDemand = toCount(hostRow.demand);

    // Demand: max (two views of one traffic) or add (disjoint source). Never lose the committed count.
    const requestCount =
      demandMerge === "add" ? existing.requestCount + hostDemand : Math.max(existing.requestCount, hostDemand);

    // Recency: advance `lastSeen` only if the host's bucket is NEWER (never rewind committed recency).
    let lastSeen = existing.lastSeen;
    if (typeof hostRow.recency === "number" && Number.isFinite(hostRow.recency)) {
      const hostSeen = new Date(hostRow.recency).toISOString();
      if (hostSeen > existing.lastSeen) lastSeen = hostSeen;
    }

    byRoute.set(route, {
      ...existing,
      requestCount,
      lastSeen,
      // tierHits / generationCostMs / generationCostUsd / prebakeCandidate carried from the committed
      // row untouched — the host cannot attest to Ever Zero internals (NFR-007). emptyRow() supplies zeros
      // only for a genuinely host-only route, never fabricated from host data.
    });
  }

  const routes = [...byRoute.values()].sort((a, b) => a.route.localeCompare(b.route));
  return {
    version: options.version ?? committed.version ?? TRAFFIC_ARTIFACT_VERSION,
    generatedAt: options.generatedAt ?? committed.generatedAt,
    routes,
  };
}
