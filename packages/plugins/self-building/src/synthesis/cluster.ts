/**
 * @ever-zero/plugin-self-building — cluster: coalesce semantically related demand misses (§8.1; FR-004).
 *
 * Many near-identical probes for the same missing resource MUST become ONE candidate, not many
 * proposals (FR-004). This is a deterministic, embedding-free default: normalized-intent token
 * Jaccard similarity with single-link agglomeration above a threshold. It is reproducible (an
 * offline pass MUST be — NFR-006) and needs no vendor.
 *
 * The candidate intent for a cluster is its highest-demand member's intent (the representative the
 * operator/model reads). The cluster `weight` is the summed member counts (anomaly-gated downstream
 * before it can drive creation — FR-016).
 *
 * The swappable backend §8.1 implies is now a TYPED extension point: `SemanticSimilarityBackend`
 * (seams.ts), adapted into the {@link SimilarityFn} this module already accepts via `similarityFnOf`.
 * The token-Jaccard default ({@link jaccardSimilarity}) is the deterministic floor that works with
 * no embedding backend installed.
 *
 * REALIZED: the embedding-cosine backend is now built as an ADDITIVE, opt-in + creds-gated seam —
 *   `createEmbeddingCosineBackend(createOpenAIEmbedder())` in `embedding.ts`, a `SemanticSimilarityBackend`
 *   whose `score` is cosine over OpenAI `text-embedding-3-small` vectors (cached by intent). It reaches
 *   the REST API over `fetch` (no SDK vendored, CON-001), so it is injected only when a live key is
 *   present; the token-Jaccard default ({@link jaccardSimilarity}) remains the creds-free default.
 */

import type { DemandCluster, DemandLedger, DemandLedgerEntry } from '../contracts.js';

/** A pluggable similarity over two normalized intents in [0,1]. Default: token Jaccard. */
export type SimilarityFn = (a: string, b: string) => number;

/** The default single-link join threshold (token-Jaccard >= this joins two intents). */
export const DEFAULT_CLUSTER_THRESHOLD = 0.5;

export interface ClusterOptions {
  /**
   * Min similarity to join two entries into one cluster (single-link). Default
   * {@link DEFAULT_CLUSTER_THRESHOLD} (0.5). Clamped to [0,1].
   */
  threshold?: number;
  /** The similarity backend. Default: deterministic token-Jaccard (no embeddings). */
  similarity?: SimilarityFn;
  /**
   * Optional safety cap on how many distinct clusters to emit (a pathological ledger of all-unique
   * intents would otherwise be O(n) clusters). When set and exceeded, the LOWEST-weight clusters
   * are dropped (the strongest organic demand is kept). OPTIONAL — unset preserves prior behavior
   * (no cap). Surfaced so an operator can bound an offline pass's work without changing the default.
   */
  maxClusters?: number;
}

/** Clamp a numeric threshold into the valid [0,1] similarity range. */
function clampThreshold(threshold: number): number {
  if (!Number.isFinite(threshold)) return DEFAULT_CLUSTER_THRESHOLD;
  return Math.min(1, Math.max(0, threshold));
}

/** Tokenize a normalized intent into a set of word tokens (the intent is already lower/collapsed). */
function tokenize(intent: string): Set<string> {
  if (typeof intent !== 'string') return new Set();
  return new Set(intent.split(/\s+/).filter((t) => t.length > 0));
}

/** Token Jaccard similarity in [0,1] — the deterministic, embedding-free default. */
export function jaccardSimilarity(a: string, b: string): number {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.size === 0 && tb.size === 0) return 1;
  let intersection = 0;
  for (const t of ta) if (tb.has(t)) intersection += 1;
  const union = ta.size + tb.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Cluster a ledger's entries. Single-link agglomeration: an entry joins a cluster if it is
 * similar (>= threshold) to ANY member. Deterministic given the (sorted) input order.
 *
 * Hardened: a missing/empty `entries` array yields `[]`; entries are sorted by descending count
 * (ties broken stably by intent) so the representative is always the strongest, reproducible signal.
 *
 * @param ledger  the demand ledger to cluster
 * @param options threshold + similarity backend + optional cluster cap (see {@link ClusterOptions})
 */
export function clusterLedger(
  ledger: DemandLedger,
  options: ClusterOptions = {},
): DemandCluster[] {
  const threshold = clampThreshold(options.threshold ?? DEFAULT_CLUSTER_THRESHOLD);
  const similarity = options.similarity ?? jaccardSimilarity;

  // Process highest-demand first so the representative (candidateIntent) is the strongest signal.
  // The intent tiebreak makes the order total (deterministic) even when counts collide (NFR-006).
  const entries = [...(ledger.entries ?? [])].sort(
    (a, b) => b.count - a.count || a.intent.localeCompare(b.intent),
  );
  const clusters: DemandLedgerEntry[][] = [];

  for (const entry of entries) {
    let placed = false;
    for (const members of clusters) {
      if (members.some((m) => similarity(m.intent, entry.intent) >= threshold)) {
        members.push(entry);
        placed = true;
        break;
      }
    }
    if (!placed) clusters.push([entry]);
  }

  const result = clusters.map((members) => ({
    candidateIntent: members[0]?.intent ?? '',
    members,
    weight: members.reduce((sum, m) => sum + m.count, 0),
  }));

  // Optional cap: keep the strongest organic demand, drop the weakest tail (deterministic order).
  if (options.maxClusters !== undefined && result.length > options.maxClusters) {
    return [...result]
      .sort((a, b) => b.weight - a.weight || a.candidateIntent.localeCompare(b.candidateIntent))
      .slice(0, Math.max(0, options.maxClusters));
  }

  return result;
}
