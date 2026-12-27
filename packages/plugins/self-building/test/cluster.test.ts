/**
 * CLUSTER (+ anomaly gate) — coalesce semantically related misses; reject manufactured demand.
 *
 * spec-028 Acceptance Scenario 3 + FR-004: "many near-identical probes for the same missing
 * resource become one candidate, not many."
 * spec-028 Edge case "Manufactured / adversarial demand" + FR-016: a fabricated spike MUST NOT by
 * itself drive creation; it is anomaly-gated and surfaced as a content gap, never a route.
 *
 * The clustering default is deterministic token-Jaccard (no embeddings, no model) — reproducible
 * for an offline pass (NFR-006). The anomaly heuristics are likewise pure + deterministic.
 */

import { describe, expect, it } from 'vitest';
import { clusterLedger, jaccardSimilarity } from '../src/synthesis/cluster.js';
import { gateAnomaly } from '../src/synthesis/anomaly.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { createSynthesisPipeline } from '../src/pipeline.js';
import { InMemoryEverStore } from '../src/store.js';
import type { DemandLedger } from '../src/contracts.js';
import {
  cluster,
  emptyGrounding,
  FIXED_NOW,
  ledgerEntry,
  makeSpool,
  mockEvals,
  mockPreview,
} from './helpers.js';

describe('cluster: coalesce semantically related misses (FR-004)', () => {
  it('merges near-identical intents into a single candidate (not many proposals)', () => {
    const ledger: DemandLedger = {
      version: 'v1',
      entries: [
        ledgerEntry({ intent: 'remote react jobs', count: 5 }),
        ledgerEntry({ intent: 'react jobs remote', count: 3 }),
        ledgerEntry({ intent: 'remote react developer jobs', count: 2 }),
      ],
    };
    const clusters = clusterLedger(ledger, { threshold: 0.5 });
    expect(clusters).toHaveLength(1);
    // candidateIntent is the highest-demand member (the representative the operator/model reads).
    expect(clusters[0]?.candidateIntent).toBe('remote react jobs');
    expect(clusters[0]?.weight).toBe(10);
  });

  it('keeps semantically unrelated misses in separate clusters', () => {
    const ledger: DemandLedger = {
      version: 'v1',
      entries: [
        ledgerEntry({ intent: 'remote react jobs', count: 5 }),
        ledgerEntry({ intent: 'italian pasta recipes', count: 4 }),
      ],
    };
    const clusters = clusterLedger(ledger, { threshold: 0.5 });
    expect(clusters).toHaveLength(2);
  });

  it('jaccardSimilarity is a deterministic [0,1] token overlap with no vendor', () => {
    expect(jaccardSimilarity('react jobs', 'react jobs')).toBe(1);
    expect(jaccardSimilarity('react jobs', 'python jobs')).toBeCloseTo(1 / 3, 5);
    expect(jaccardSimilarity('react', 'pasta')).toBe(0);
  });

  it('accepts an injected similarity backend (the M1 embedding seam) without changing output shape', () => {
    const ledger: DemandLedger = {
      version: 'v1',
      entries: [
        ledgerEntry({ intent: 'jobs', count: 3 }),
        ledgerEntry({ intent: 'careers', count: 2 }),
      ],
    };
    // A fake "embedding" similarity that treats jobs/careers as synonyms.
    const clusters = clusterLedger(ledger, { threshold: 0.5, similarity: () => 0.9 });
    expect(clusters).toHaveLength(1);
  });
});

describe('anomaly gate: manufactured demand never drives creation (FR-016)', () => {
  it('allows organic demand: enough weight, enough distinct sources, no burst', () => {
    const c = cluster({
      candidateIntent: 'remote react jobs',
      members: [
        ledgerEntry({ intent: 'remote react jobs', count: 4, exemplars: ['a'], lastSeen: '2026-06-01T09:00:00.000Z' }),
        ledgerEntry({ intent: 'react jobs remote', count: 4, exemplars: ['b'], lastSeen: '2026-06-02T14:00:00.000Z' }),
        ledgerEntry({ intent: 'remote dev jobs', count: 2, exemplars: ['c'], lastSeen: '2026-06-03T11:00:00.000Z' }),
      ],
    });
    const verdict = gateAnomaly(c, DEFAULT_CONFIG.anomaly);
    expect(verdict.allowed).toBe(true);
    expect(verdict.reason).toBe('organic');
    expect(verdict.effectiveWeight).toBe(10);
  });

  it('blocks below-min-demand singleton-probe noise', () => {
    const c = cluster({
      candidateIntent: 'obscure thing',
      members: [ledgerEntry({ intent: 'obscure thing', count: 1, exemplars: ['x'] })],
    });
    const verdict = gateAnomaly(c, DEFAULT_CONFIG.anomaly);
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toBe('below-min-demand');
  });

  it('damps a single-source / few-exemplar spike so it cannot clear minDemand on its own', () => {
    // High raw weight (16) but only one distinct exemplar => one manufactured source; damp 0.25 =>
    // effective 4.0, strictly below minDemand 5, so the spike alone is blocked.
    const c = cluster({
      candidateIntent: 'buy cheap pills',
      members: [
        ledgerEntry({ intent: 'buy cheap pills', count: 16, exemplars: ['spam'], lastSeen: '2026-06-06T03:00:00.000Z' }),
      ],
    });
    const verdict = gateAnomaly(c, DEFAULT_CONFIG.anomaly);
    expect(verdict.allowed).toBe(false);
    // raw 16 >= minDemand 5, so the block reason is the manufactured shape, not "below-min".
    expect(verdict.reason).not.toBe('below-min-demand');
    expect(verdict.effectiveWeight).toBe(4); // 16 * 0.25 — discounted, never the raw count
    expect(verdict.effectiveWeight).toBeLessThan(16);
  });

  it('damps a burst concentrated in one recency window', () => {
    const c = cluster({
      candidateIntent: 'flash spike intent',
      members: [
        ledgerEntry({ intent: 'flash spike intent', count: 30, exemplars: ['a', 'b', 'c'], lastSeen: '2026-06-06T03:15:00.000Z' }),
      ],
    });
    const verdict = gateAnomaly(c, DEFAULT_CONFIG.anomaly);
    expect(verdict.effectiveWeight).toBeLessThan(30);
  });
});

describe('pipeline.cluster: anomaly-blocked clusters become content gaps, never routes (FR-016)', () => {
  it('drops a manufactured-spike cluster and logs it as a content gap with the anomaly reason', async () => {
    const store = new InMemoryEverStore();
    const pipeline = createSynthesisPipeline({
      store,
      spool: makeSpool(),
      grounding: emptyGrounding,
      evals: mockEvals({}),
      preview: mockPreview(),
      now: FIXED_NOW,
    });

    const ledger: DemandLedger = {
      version: 'v1',
      entries: [
        // 16 hits, one source, one recency bucket => damped (0.25) to 4.0, below minDemand 5 => blocked.
        ledgerEntry({ intent: 'manufactured doorway', count: 16, exemplars: ['bot'], lastSeen: '2026-06-06T03:00:00.000Z' }),
      ],
    };

    const allowed = await pipeline.cluster(ledger);
    expect(allowed).toHaveLength(0); // no cluster survives to drive creation

    const gaps = store.listGaps();
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.reason).toBe('no-backing-data');
    expect(gaps[0]?.exemplars[0]).toMatch(/^anomaly-gated:/);
  });

  it('passes an organic cluster through with its anomaly-discounted effective weight', async () => {
    const store = new InMemoryEverStore();
    const pipeline = createSynthesisPipeline({
      store,
      spool: makeSpool(),
      grounding: emptyGrounding,
      evals: mockEvals({}),
      preview: mockPreview(),
      now: FIXED_NOW,
    });

    const ledger: DemandLedger = {
      version: 'v1',
      entries: [
        ledgerEntry({ intent: 'remote react jobs', count: 4, exemplars: ['a'], lastSeen: '2026-06-01T09:00:00.000Z' }),
        ledgerEntry({ intent: 'react jobs remote', count: 4, exemplars: ['b'], lastSeen: '2026-06-02T14:00:00.000Z' }),
        ledgerEntry({ intent: 'remote dev jobs', count: 2, exemplars: ['c'], lastSeen: '2026-06-03T11:00:00.000Z' }),
      ],
    };

    const allowed = await pipeline.cluster(ledger);
    expect(allowed).toHaveLength(1);
    expect(allowed[0]?.weight).toBe(10);
    expect(store.listGaps()).toHaveLength(0);
  });
});
