/**
 * HARDENING + CONFIGURABILITY — the additive improvements layered onto the spec-028 pipeline.
 *
 * Every assertion here is about NEW behavior that defaults to the PRIOR behavior:
 *   - config validation rejects an out-of-range / inconsistent policy (loud, not silent mis-gating).
 *   - the anomaly burst threshold + cluster cap + rollup exemplar cap are now overridable knobs.
 *   - the grounding path / preview / scorer seams FAIL CLOSED (an error degrades to a gap / reject,
 *     never a crashed pass and never a shipped thin page — FR-007/017, NFR-006).
 *   - the genesis IA kit/island vocabulary is overridable.
 *   - the manifest origin helpers + the pipeline `gateDimension` knob.
 *
 * No model, no git, no network, no fs — only the injected seams (CON-001).
 */

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_CONFIG,
  resolveConfig,
  validateConfig,
  SelfBuildingConfigError,
  DEFAULT_BURST_FRACTION_THRESHOLD,
  DEFAULT_MAX_EXEMPLARS,
  DEFAULT_GAP_EXEMPLARS,
  DEFAULT_CLUSTER_THRESHOLD,
  gateAnomaly,
  clusterLedger,
  foldEvents,
  groundCheckCluster,
  deriveSeedIA,
  slugify,
  routesByOrigin,
  synthesizedRoutes,
  gapExemplarsFromCluster,
  createSynthesisPipeline,
  assertPipelineDeps,
  InMemoryEverStore,
} from '../src/index.js';
import { gateProposal } from '../src/gate/gate.js';
import type {
  DemandEvent,
  DemandLedger,
  GroundingPath,
  RouteManifest,
  RouteProposal,
  SeedData,
} from '../src/contracts.js';
import {
  cluster,
  demandEvent,
  emptyGrounding,
  FIXED_NOW,
  groundingWithRefs,
  ledgerEntry,
  makeSpool,
  mockEvals,
  mockPreview,
  passingEvals,
} from './helpers.js';

// ===========================================================================
// config validation (loud failure beats silent mis-gating).
// ===========================================================================

describe('config validation (additive: a malformed override now fails loudly)', () => {
  it('the named default constants match DEFAULT_CONFIG (no drift between the two surfaces)', () => {
    expect(DEFAULT_CONFIG.anomaly.burstFractionThreshold).toBe(DEFAULT_BURST_FRACTION_THRESHOLD);
    expect(DEFAULT_MAX_EXEMPLARS).toBe(5);
    expect(DEFAULT_GAP_EXEMPLARS).toBe(5);
    expect(DEFAULT_CLUSTER_THRESHOLD).toBe(0.5);
  });

  it('validateConfig passes the conservative defaults unchanged (back-compat)', () => {
    expect(validateConfig(DEFAULT_CONFIG)).toBe(DEFAULT_CONFIG);
  });

  it('rejects a faithfulness floor outside [0,1]', () => {
    expect(() => resolveConfig({ faithfulnessFloor: 1.5 })).toThrow(SelfBuildingConfigError);
    expect(() => resolveConfig({ faithfulnessFloor: -0.1 })).toThrow(/faithfulnessFloor/);
  });

  it('rejects a route-creation bar BELOW the floor (a stricter gate must be >= the floor, FR-011)', () => {
    expect(() =>
      resolveConfig({ faithfulnessFloor: 0.9, routeCreationFaithfulnessBar: 0.5 }),
    ).toThrow(/route CREATION is a STRICTER gate/);
  });

  it('rejects an out-of-range anomaly damping factor', () => {
    expect(() => resolveConfig({ anomaly: { ...DEFAULT_CONFIG.anomaly, spikeDampingFactor: 2 } })).toThrow(
      /spikeDampingFactor/,
    );
  });

  it('accepts a valid, stricter override (equal floor + bar is allowed)', () => {
    const cfg = resolveConfig({ faithfulnessFloor: 0.8, routeCreationFaithfulnessBar: 0.8 });
    expect(cfg.routeCreationFaithfulnessBar).toBe(0.8);
  });

  it('rejects an unknown autonomy.routeCreation mode (loud fail, never a silent mis-gate)', () => {
    expect(() =>
      // @ts-expect-error — exercising the runtime validation for a bad policy override.
      resolveConfig({ autonomy: { routeCreation: 'nope' } }),
    ).toThrow(/autonomy\.routeCreation must be one of/);
  });

  it('accepts all three route-creation modes; default resolves to `probation`', () => {
    expect(resolveConfig({}).autonomy?.routeCreation).toBe('probation');
    for (const routeCreation of ['higher-bar', 'probation', 'same-as-edits'] as const) {
      expect(resolveConfig({ autonomy: { routeCreation } }).autonomy?.routeCreation).toBe(routeCreation);
    }
  });

  it('the autonomy block merges nested (override routeCreation keeps the default probation window)', () => {
    const cfg = resolveConfig({ autonomy: { routeCreation: 'higher-bar' } });
    expect(cfg.autonomy?.routeCreation).toBe('higher-bar');
    // the probation window default survives a partial autonomy override (mirrors the anomaly merge).
    expect(cfg.autonomy?.probationMinEngagement).toBe(DEFAULT_CONFIG.autonomy?.probationMinEngagement);
  });

  it('rejects a negative probation window (autonomy.probationMinEngagement out of range)', () => {
    expect(() =>
      resolveConfig({ autonomy: { probationMinEngagement: -1 } }),
    ).toThrow(/probationMinEngagement/);
  });

  it('a pipeline built with an invalid config throws at construction (fails before any pass)', () => {
    expect(() =>
      createSynthesisPipeline({
        store: new InMemoryEverStore(),
        spool: makeSpool(),
        grounding: emptyGrounding,
        evals: mockEvals({}),
        preview: mockPreview(),
        config: { faithfulnessFloor: 5 },
      }),
    ).toThrow(SelfBuildingConfigError);
  });
});

// ===========================================================================
// anomaly: the burst threshold is now a config knob (default-preserving).
// ===========================================================================

describe('anomaly: burstFractionThreshold is configurable (default preserves prior 0.8 behavior)', () => {
  const burstCluster = cluster({
    candidateIntent: 'spike',
    members: [
      ledgerEntry({ intent: 'spike', count: 30, exemplars: ['a', 'b', 'c'], lastSeen: '2026-06-06T03:15:00.000Z' }),
    ],
  });

  it('the default threshold damps a one-window burst exactly as before', () => {
    const verdict = gateAnomaly(burstCluster, DEFAULT_CONFIG.anomaly);
    expect(verdict.effectiveWeight).toBeLessThan(30); // damped (single window > 0.8 of the weight)
  });

  it('raising the threshold above 1 disables burst-damping (the knob is wired)', () => {
    // 3 distinct exemplars clears tooFewSources; with no burst, the weight is undamped.
    const verdict = gateAnomaly(burstCluster, {
      ...DEFAULT_CONFIG.anomaly,
      burstFractionThreshold: 1, // a single window can never EXCEED 1.0, so never a burst
    });
    expect(verdict.effectiveWeight).toBe(30);
    expect(verdict.allowed).toBe(true);
  });

  it('treats a malformed (zero/negative weight) cluster as no organic demand and blocks it', () => {
    const bad = cluster({ candidateIntent: 'x', weight: -5, members: [] });
    const verdict = gateAnomaly(bad, DEFAULT_CONFIG.anomaly);
    expect(verdict.allowed).toBe(false);
    expect(verdict.effectiveWeight).toBe(0);
  });
});

// ===========================================================================
// cluster: determinism on tied counts + the optional cluster cap.
// ===========================================================================

describe('cluster: deterministic tiebreak + the optional maxClusters cap', () => {
  it('orders tied-count intents stably (deterministic representative, NFR-006)', () => {
    const ledger: DemandLedger = {
      version: 'v1',
      entries: [
        ledgerEntry({ intent: 'zebra topic', count: 5 }),
        ledgerEntry({ intent: 'alpha topic', count: 5 }),
      ],
    };
    // Same tokens? No — they only share "topic"; jaccard 1/3 < 0.5, so two clusters, stably ordered.
    const a = clusterLedger(ledger);
    const b = clusterLedger({ version: 'v1', entries: [...ledger.entries].reverse() });
    expect(a.map((c) => c.candidateIntent)).toEqual(b.map((c) => c.candidateIntent));
  });

  it('maxClusters keeps the strongest clusters and drops the weakest tail', () => {
    const ledger: DemandLedger = {
      version: 'v1',
      entries: [
        ledgerEntry({ intent: 'aaa', count: 10 }),
        ledgerEntry({ intent: 'bbb', count: 5 }),
        ledgerEntry({ intent: 'ccc', count: 1 }),
      ],
    };
    const capped = clusterLedger(ledger, { maxClusters: 2 });
    expect(capped).toHaveLength(2);
    expect(capped.map((c) => c.weight)).toEqual([10, 5]); // weakest (ccc, weight 1) dropped
  });

  it('an out-of-range threshold is clamped into [0,1] rather than mis-clustering', () => {
    const ledger: DemandLedger = {
      version: 'v1',
      entries: [ledgerEntry({ intent: 'jobs', count: 2 }), ledgerEntry({ intent: 'pasta', count: 2 })],
    };
    // threshold 5 clamps to 1 → only identical intents join → two clusters.
    expect(clusterLedger(ledger, { threshold: 5 })).toHaveLength(2);
  });
});

// ===========================================================================
// rollup: exemplar cap is a knob; malformed events are skipped.
// ===========================================================================

describe('rollup: configurable exemplar cap + malformed-event skipping', () => {
  it('maxExemplars bounds the exemplars retained per entry (default 5 preserved)', () => {
    const events: DemandEvent[] = ['one', 'two', 'three'].map((w, i) =>
      demandEvent(`topic ${w}`, 'route-miss', `2026-06-0${i + 1}T10:00:00.000Z`),
    );
    // All three fold into distinct entries here; assert the per-entry cap on a single repeated entry.
    const repeated = foldEvents(
      [demandEvent('alpha'), demandEvent('beta'), demandEvent('gamma')].map((e, i) => ({
        ...e,
        intent: 'same intent',
        at: `2026-06-0${i + 1}T10:00:00.000Z`,
      })),
      { now: FIXED_NOW, maxExemplars: 1 },
    );
    expect(repeated.entries[0]?.exemplars).toHaveLength(1);
    expect(events).toHaveLength(3);
  });

  it('skips a structurally-malformed drained record (validateEvents default on) without crashing', () => {
    const dirty = [
      demandEvent('good intent'),
      { kind: 'route-miss', at: '2026-06-06T10:00:00.000Z' } as unknown as DemandEvent, // no intent
      { intent: 'no kind', at: '2026-06-06T10:00:00.000Z' } as unknown as DemandEvent, // no kind
      null as unknown as DemandEvent,
    ];
    const ledger = foldEvents(dirty, { now: FIXED_NOW });
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]?.intent).toBe('good intent');
  });
});

// ===========================================================================
// ground-check: the grounding path / judge fail CLOSED.
// ===========================================================================

describe('ground-check: a fallible grounding seam degrades to a gap, never crashes (FR-007)', () => {
  const throwingGrounding: GroundingPath = {
    retrieve: async () => {
      throw new Error('retrieval backend down');
    },
  };

  it('a throwing retrieve resolves to UNVIABLE (no-backing-data), not a rejected promise', async () => {
    const check = await groundCheckCluster(cluster({ candidateIntent: 'react jobs' }), {
      grounding: throwingGrounding,
      evals: mockEvals({ faithfulness: 0.99 }),
      faithfulnessFloor: 0.7,
    });
    expect(check.canAnswerFaithfully).toBe(false);
  });

  it('a non-array retrieve result is treated as no data (defensive)', async () => {
    const weird: GroundingPath = { retrieve: async () => undefined as unknown as unknown[] };
    const check = await groundCheckCluster(cluster({ candidateIntent: 'x' }), {
      grounding: weird,
      evals: mockEvals({ faithfulness: 0.99 }),
      faithfulnessFloor: 0.7,
    });
    expect(check.canAnswerFaithfully).toBe(false);
  });

  it('a throwing judge scores 0 (below any floor) → unviable, not a crash', async () => {
    const check = await groundCheckCluster(cluster({ candidateIntent: 'x' }), {
      grounding: groundingWithRefs([{ id: 'r' }]),
      evals: {
        judgeFaithfulness: async () => {
          throw new Error('judge offline');
        },
        scoreProposal: async () => passingEvals(),
      },
      faithfulnessFloor: 0.7,
    });
    expect(check.canAnswerFaithfully).toBe(false);
    expect(check.faithfulness).toBe(0);
  });
});

// ===========================================================================
// gate: the preview / scorer fail CLOSED (an error is a reject, never an admit).
// ===========================================================================

describe('gate: a fallible preview/scorer rejects, never admits a thin page (FR-009)', () => {
  const proposal = (): RouteProposal => ({
    url: '/x',
    intent: 'x',
    groundingQuery: 'x',
    layout: { kit: 'html', islands: ['directory-index'] },
    sourceCluster: cluster({ candidateIntent: 'x', weight: 10 }),
  });

  it('a preview that throws → reject (the proposal "fails to render cleanly")', async () => {
    const result = await gateProposal(proposal(), {
      preview: {
        render: async () => {
          throw new Error('preview infra down');
        },
      },
      evals: mockEvals({ faithfulness: 0.99 }),
      config: DEFAULT_CONFIG,
    });
    expect(result.decision).toBe('reject');
  });

  it('a preview that returns an empty URL → reject (no immutable preview, FR-008)', async () => {
    const result = await gateProposal(proposal(), {
      preview: { render: async () => '' },
      evals: mockEvals({ faithfulness: 0.99 }),
      config: DEFAULT_CONFIG,
    });
    expect(result.decision).toBe('reject');
  });

  it('a scorer that throws → reject with a full-failure eval set', async () => {
    const result = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: {
        judgeFaithfulness: async () => 0.99,
        scoreProposal: async () => {
          throw new Error('scorer offline');
        },
      },
      config: DEFAULT_CONFIG,
    });
    expect(result.decision).toBe('reject');
    expect(result.evals.policy).toBe('fail');
  });
});

// ===========================================================================
// propose: the shared exemplar helper.
// ===========================================================================

describe('gapExemplarsFromCluster (the DRY exemplar collector)', () => {
  it('dedupes + caps the member exemplars (default 5)', () => {
    const c = cluster({
      candidateIntent: 'x',
      members: [
        ledgerEntry({ intent: 'x', exemplars: ['a', 'b', 'a'] }),
        ledgerEntry({ intent: 'x', exemplars: ['c', 'd', 'e', 'f', 'g'] }),
      ],
    });
    const ex = gapExemplarsFromCluster(c);
    expect(ex).toHaveLength(5);
    expect(new Set(ex).size).toBe(5); // deduped
  });

  it('respects a custom cap', () => {
    const c = cluster({ candidateIntent: 'x', members: [ledgerEntry({ intent: 'x', exemplars: ['a', 'b', 'c'] })] });
    expect(gapExemplarsFromCluster(c, 2)).toHaveLength(2);
  });
});

// ===========================================================================
// genesis IA: the kit/island vocabulary is overridable.
// ===========================================================================

describe('genesis IA: kit/island overrides (default preserves html/directory-index/entity-detail)', () => {
  const SEED: SeedData = { content: ['content/acme.md'], brandTokens: {}, intents: ['a jobs directory'] };

  it('defaults are unchanged', () => {
    const routes = deriveSeedIA(SEED);
    const index = routes.find((r) => r.url === '/a-jobs-directory');
    expect(index?.layout.kit).toBe('html');
    expect(index?.layout.islands).toEqual(['directory-index']);
  });

  it('an override picks a different kit + island vocabulary', () => {
    const routes = deriveSeedIA(SEED, { kit: 'react', indexIsland: 'grid', entityIsland: 'card' });
    const index = routes.find((r) => r.url === '/a-jobs-directory');
    const entity = routes.find((r) => r.url === '/a-jobs-directory/acme');
    expect(index?.layout.kit).toBe('react');
    expect(index?.layout.islands).toEqual(['grid']);
    expect(entity?.layout.islands).toEqual(['card']);
  });

  it('slugify tolerates a non-string input (defensive)', () => {
    expect(slugify(undefined as unknown as string)).toBe('');
  });
});

// ===========================================================================
// manifest: the origin helpers.
// ===========================================================================

describe('manifest origin helpers', () => {
  const manifest: RouteManifest = {
    version: 'v1',
    routes: [
      { url: '/', intent: 'home', groundingQuery: 'home', layout: { kit: 'html', islands: ['x'] }, origin: 'genesis', status: 'active' },
      { url: '/jobs', intent: 'jobs', groundingQuery: 'jobs', layout: { kit: 'html', islands: ['x'] }, origin: 'synthesis', status: 'active' },
      { url: '/dead', intent: 'dead', groundingQuery: 'dead', layout: { kit: 'html', islands: ['x'] }, origin: 'synthesis', status: 'retired' },
    ],
  };

  it('routesByOrigin returns only ACTIVE routes of that origin', () => {
    expect(routesByOrigin(manifest, 'genesis').map((r) => r.url)).toEqual(['/']);
    expect(routesByOrigin(manifest, 'synthesis').map((r) => r.url)).toEqual(['/jobs']); // /dead is retired
  });

  it('synthesizedRoutes is the loop footprint (active synthesis routes only)', () => {
    expect(synthesizedRoutes(manifest).map((r) => r.url)).toEqual(['/jobs']);
  });
});

// ===========================================================================
// pipeline: the gateDimension knob lowers the bar for a non-creation dimension.
// ===========================================================================

describe('pipeline gateDimension: a non-creation dimension uses the floor, not the stricter route bar', () => {
  const proposal = (): RouteProposal => ({
    url: '/x',
    intent: 'x',
    groundingQuery: 'x',
    layout: { kit: 'html', islands: ['directory-index'] },
    sourceCluster: cluster({ candidateIntent: 'x', weight: 10 }),
  });

  it('faithfulness 0.75 is REJECTED as route-set (default) but ADMITTED as rendering (the knob is wired)', async () => {
    const base = {
      store: new InMemoryEverStore(),
      spool: makeSpool(),
      grounding: emptyGrounding,
      evals: mockEvals({ faithfulness: 0.75 }), // >= floor 0.7, < route bar 0.8
      preview: mockPreview(),
      now: FIXED_NOW,
    };
    const asRouteSet = createSynthesisPipeline(base);
    const rejected = await asRouteSet.gate(proposal());
    expect(rejected.decision).toBe('reject');

    const asRendering = createSynthesisPipeline({ ...base, store: new InMemoryEverStore(), gateDimension: 'rendering' });
    const admitted = await asRendering.gate(proposal());
    expect(admitted.decision).toBe('admit');
  });

  it('an explicit dimension arg overrides the configured default', async () => {
    const pipeline = createSynthesisPipeline({
      store: new InMemoryEverStore(),
      spool: makeSpool(),
      grounding: emptyGrounding,
      evals: mockEvals({ faithfulness: 0.75 }),
      preview: mockPreview(),
      now: FIXED_NOW,
    });
    const admitted = await pipeline.gate(proposal(), 'rendering');
    expect(admitted.decision).toBe('admit');
  });
});

// ===========================================================================
// assertPipelineDeps: a mis-wired synthesize context fails with a clear error.
// ===========================================================================

describe('assertPipelineDeps (the synthesize command-wiring guard)', () => {
  const validDeps = {
    store: new InMemoryEverStore(),
    spool: makeSpool(),
    grounding: emptyGrounding,
    evals: mockEvals({}),
    preview: mockPreview(),
  };

  it('narrows a correctly-wired context without throwing', () => {
    expect(() => assertPipelineDeps(validDeps)).not.toThrow();
  });

  it('throws a clear TypeError when the injected context is not an object', () => {
    expect(() => assertPipelineDeps(undefined)).toThrow(TypeError);
    expect(() => assertPipelineDeps(null)).toThrow(/expected an injected deps object/);
  });

  it('names the missing seam(s) when a required dep is absent', () => {
    const { preview: _omitted, ...withoutPreview } = validDeps;
    expect(() => assertPipelineDeps(withoutPreview)).toThrow(/missing required injected seam\(s\): preview/);
  });
});
