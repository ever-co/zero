/**
 * @ever-zero/plugin-self-building — anomaly/rate-gating against manufactured demand (FR-016, §8.1).
 *
 * Before a cluster can drive route creation, its aggregate demand MUST pass anomaly-gating: a
 * fabricated spike (an attacker probing many fake URLs/search terms) MUST NOT by itself trigger a
 * route (FR-016, spec edge case "Manufactured / adversarial demand"; synthesis-gate.policy.md §4).
 *
 * The detector is DETERMINISTIC (NFR-006) — a closed-form rate-limiting + source-diversity model, not
 * a literal trained ML classifier (a trained model would be non-reproducible offline and would vendor a
 * dependency, CON-001). Its heuristics, all conservative:
 *   - below `minDemand` organic weight ⇒ blocked (kills singleton-probe noise).
 *   - too few DISTINCT exemplars ⇒ treated as one manufactured source, weight is damped.
 *   - a burst (most of the weight sharing one recency window) ⇒ weight is damped by
 *     `spikeDampingFactor` so a spike alone cannot clear `minDemand` (rate-limiting in time).
 *   - low SOURCE-DIVERSITY ENTROPY ⇒ damped. Real organic demand spreads across MANY distinct sources;
 *     astroturfed demand concentrates in one/few. The normalized Shannon entropy of the per-source
 *     weight distribution ({@link sourceDiversityEntropy}) measures this in [0,1] — below the floor
 *     ({@link AnomalyConfig.minSourceDiversityEntropy}) the weight is damped (rate-limiting in sources).
 * The EFFECTIVE (damped) weight is what downstream ranking/creation sees — never the raw count.
 *
 * Both the burst threshold and the source-diversity-entropy floor are config knobs
 * ({@link AnomalyConfig.burstFractionThreshold} / {@link AnomalyConfig.minSourceDiversityEntropy}),
 * each defaulting to its prior/conservative value so existing callers see no behavior change.
 */

import {
  DEFAULT_BURST_FRACTION_THRESHOLD,
  DEFAULT_MIN_SOURCE_DIVERSITY_ENTROPY,
  type AnomalyConfig,
} from '../config.js';
import type { AnomalyVerdict, DemandCluster } from '../contracts.js';

/** How many leading chars of an ISO timestamp identify the hour window (`YYYY-MM-DDTHH`). */
const HOUR_BUCKET_LENGTH = 13;

/** Bucket a member's recency to the hour to detect burst concentration cheaply + deterministically. */
function recencyBucket(lastSeen: string): string {
  return lastSeen.slice(0, HOUR_BUCKET_LENGTH); // YYYY-MM-DDTHH
}

/**
 * The NORMALIZED Shannon entropy of a cluster's per-SOURCE weight distribution, in [0,1]. Each member
 * contributes its `count` spread evenly across its distinct exemplars (the "sources" that probed for
 * the intent); the entropy of that distribution measures how spread the demand is:
 *
 *   - 1.0  ⇒ the weight is split EVENLY across many distinct sources (organic — no source dominates).
 *   - ~0   ⇒ the weight is concentrated in ONE source (a single manufactured origin astroturfing).
 *
 * Normalized by `log2(#sources)` so the floor is comparable across clusters of different source counts
 * (a uniform distribution always scores 1.0 regardless of how many sources). A cluster with 0 or 1
 * distinct source scores 0 (no diversity — a single origin, the strongest manufactured signal). Pure +
 * deterministic (NFR-006): identical input ⇒ identical entropy, no model, no vendor.
 *
 * @param cluster the demand cluster whose exemplar-source distribution is measured
 */
export function sourceDiversityEntropy(cluster: DemandCluster): number {
  const members = cluster.members ?? [];
  // Accumulate weight per distinct source (exemplar). A member with N exemplars and count C spreads C
  // evenly over its N sources (we don't know which exemplar each hit came from, so split uniformly).
  const perSource = new Map<string, number>();
  for (const m of members) {
    const sources = [...new Set((m.exemplars ?? []).filter((e) => e.length > 0))];
    if (sources.length === 0) continue;
    const count = Number.isFinite(m.count) && m.count > 0 ? m.count : 0;
    if (count === 0) continue;
    const share = count / sources.length;
    for (const s of sources) perSource.set(s, (perSource.get(s) ?? 0) + share);
  }
  const weights = [...perSource.values()];
  const total = weights.reduce((sum, w) => sum + w, 0);
  // 0 or 1 distinct source ⇒ no diversity (a single origin is the strongest manufactured signal).
  if (weights.length <= 1 || total <= 0) return 0;
  let entropy = 0;
  for (const w of weights) {
    const p = w / total;
    if (p > 0) entropy -= p * Math.log2(p);
  }
  // Normalize by the maximum possible entropy (a uniform distribution over the same source count).
  const maxEntropy = Math.log2(weights.length);
  return maxEntropy > 0 ? Math.min(1, Math.max(0, entropy / maxEntropy)) : 0;
}

/**
 * Compute an anomaly verdict for a cluster. Returns the EFFECTIVE (anomaly-discounted) weight and
 * whether the cluster is allowed to proceed to grounding-check / creation.
 *
 * Hardened: a malformed cluster (empty/negative weight, missing members) is treated as ZERO organic
 * demand and blocked rather than throwing — an offline pass over a possibly-corrupt ledger must never
 * crash, and "we couldn't establish organic demand" is the safe (blocking) verdict (FR-016).
 *
 * @param cluster the demand cluster whose aggregate weight is being gated
 * @param config  the anomaly/rate-gating knobs (see {@link AnomalyConfig})
 */
export function gateAnomaly(cluster: DemandCluster, config: AnomalyConfig): AnomalyVerdict {
  const members = cluster.members ?? [];
  const rawWeight = Number.isFinite(cluster.weight) && cluster.weight > 0 ? cluster.weight : 0;

  const distinctExemplars = new Set(
    members.flatMap((m) => m.exemplars ?? []).filter((e) => e.length > 0),
  ).size;

  // Burst detection: what fraction of the weight sits in its single busiest recency bucket?
  const bucketWeights = new Map<string, number>();
  for (const m of members) {
    const bucket = recencyBucket(m.lastSeen);
    bucketWeights.set(bucket, (bucketWeights.get(bucket) ?? 0) + m.count);
  }
  const peakBucket = Math.max(0, ...bucketWeights.values());
  const burstFraction = rawWeight > 0 ? peakBucket / rawWeight : 0;
  const burstThreshold = config.burstFractionThreshold ?? DEFAULT_BURST_FRACTION_THRESHOLD;
  const isBurst = burstFraction > burstThreshold && bucketWeights.size <= 1;
  const tooFewSources = distinctExemplars < config.minDistinctExemplars;

  // Source-diversity entropy: real demand spreads across many distinct sources (high entropy); a
  // fabricated spike concentrates in one/few (low entropy). Below the floor ⇒ manufactured-shape. Only
  // meaningful once there are enough distinct sources to even HAVE diversity — a cluster already caught
  // by `tooFewSources` is damped anyway, so we don't double-flag the trivially-low-source case.
  const entropyFloor = config.minSourceDiversityEntropy ?? DEFAULT_MIN_SOURCE_DIVERSITY_ENTROPY;
  const entropy = sourceDiversityEntropy(cluster);
  const lowDiversity = !tooFewSources && distinctExemplars >= 2 && entropy < entropyFloor;

  // Damp the weight when it looks manufactured (a burst, a single source, or low source diversity).
  const damp = isBurst || tooFewSources || lowDiversity ? config.spikeDampingFactor : 1;
  const effectiveWeight = rawWeight * damp;

  if (effectiveWeight < config.minDemand) {
    return {
      allowed: false,
      effectiveWeight,
      reason: pickBlockReason(rawWeight, config.minDemand, isBurst, tooFewSources, lowDiversity),
    };
  }
  return { allowed: true, effectiveWeight, reason: 'organic' };
}

function pickBlockReason(
  rawWeight: number,
  minDemand: number,
  isBurst: boolean,
  tooFewSources: boolean,
  lowDiversity: boolean,
): AnomalyVerdict['reason'] {
  // Distinguish "genuinely too small" from "would have passed raw but was damped as manufactured".
  if (rawWeight < minDemand) return 'below-min-demand';
  if (isBurst) return 'too-recent-burst';
  if (tooFewSources) return 'too-few-exemplars';
  if (lowDiversity) return 'low-source-diversity';
  return 'spike-anomaly';
}
