/**
 * ROUTE-CREATION GATE — the configurable 3-way creation knob.
 *
 * `autonomy.routeCreation` is a 3-way choice, DEFAULT `'probation'` (synthesis-gate.policy.md §3,
 * FR-011; the indexing/promotion seam FR-008/§14). This suite proves each mode produces the right
 * gate decision for a route-CREATION candidate, that the `'probation'` route is born noindex-monitored
 * and graduates once it clears its window, and that EDITING an existing route is UNAFFECTED by the knob.
 *
 *   - `'higher-bar'`    — stricter faithfulness bar + reviewed-PR-first (the prior behavior, reachable).
 *   - `'probation'` (DEFAULT) — admitted at the stricter bar, SERVES autonomously, born `noindex` and
 *     held out of the sitemap until it clears the probation engagement window.
 *   - `'same-as-edits'` — clears the SAME (floor) bar as an edit and follows the edit autonomy path.
 *
 * Constitution P10 (reviewable + reversible) + P3 (deterministic) hold for every mode. Creds-free:
 * the eval harness, preview machinery, and `.ever/` store are injected in-memory (CON-001, NFR-006).
 */

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_CONFIG,
  DEFAULT_PROBATION_MIN_ENGAGEMENT,
  DEFAULT_ROUTE_CREATION_MODE,
  resolveConfig,
  routeCreationMode,
  type RouteCreationMode,
  type SelfBuildingConfig,
} from '../src/config.js';
import {
  faithfulnessBarFor,
  indexingPolicyForCreation,
  reviewModeFor,
} from '../src/gate/autonomy.js';
import { gateProposal } from '../src/gate/gate.js';
import { commitGate } from '../src/gate/commit.js';
import { InMemoryEverStore } from '../src/store.js';
import type { RouteProposal } from '../src/contracts.js';
import {
  cluster,
  FIXED_NOW,
  ledgerEntry,
  mockEvals,
  mockPreview,
  passingEvals,
} from './helpers.js';

/** A viable route-CREATION candidate (a brand-new public URL). */
function proposal(over: Partial<RouteProposal> = {}): RouteProposal {
  return {
    url: '/remote-react-jobs',
    intent: 'remote react jobs',
    groundingQuery: 'remote react jobs',
    layout: { kit: 'html', islands: ['directory-index'] },
    sourceCluster: cluster({
      candidateIntent: 'remote react jobs',
      weight: 10,
      members: [ledgerEntry({ intent: 'remote react jobs', count: 10, exemplars: ['a', 'b'] })],
    }),
    ...over,
  };
}

/** Resolve a config pinned to a given creation mode (other defaults intact). */
function withMode(mode: RouteCreationMode): SelfBuildingConfig {
  return resolveConfig({ autonomy: { routeCreation: mode } });
}

describe('route-creation knob: the default is `probation`', () => {
  it('DEFAULT_CONFIG resolves the creation mode to `probation`', () => {
    expect(DEFAULT_ROUTE_CREATION_MODE).toBe('probation');
    expect(routeCreationMode(DEFAULT_CONFIG)).toBe('probation');
    // a config that names no autonomy block still reads the default.
    expect(routeCreationMode(resolveConfig({}))).toBe('probation');
    expect(routeCreationMode(resolveConfig({ faithfulnessFloor: 0.6 }))).toBe('probation');
  });

  it('an unknown mode fails LOUDLY at resolve (deterministic, no silent mis-gate — P3)', () => {
    expect(() =>
      // @ts-expect-error — exercising the runtime validation for a bad policy override.
      resolveConfig({ autonomy: { routeCreation: 'whatever' } }),
    ).toThrow(/autonomy\.routeCreation must be one of/);
  });
});

describe('mode `higher-bar`: stricter faithfulness bar + reviewed-PR-first (the prior behavior)', () => {
  const config = withMode('higher-bar');

  it('route CREATION is held to the STRICTER faithfulness bar (not the plain floor)', () => {
    expect(faithfulnessBarFor('route-set', config)).toBe(config.routeCreationFaithfulnessBar);
    expect(config.routeCreationFaithfulnessBar).toBeGreaterThan(config.faithfulnessFloor);
  });

  it('a faithfulness that clears the floor but NOT the stricter bar is REJECTED (degrades to a gap)', async () => {
    // 0.75: >= floor 0.7, < route bar 0.8.
    const result = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.75 }),
      config,
    });
    expect(result.decision).toBe('reject');
    expect(result.degradedTo?.reason).toBe('below-faithfulness-floor');
  });

  it('an admitted new route lands reviewed-PR (autonomous only once earned)', async () => {
    const admitted = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.95 }),
      config,
    });
    expect(admitted.decision).toBe('admit');
    expect(admitted.reviewMode).toBe('reviewed-pr');

    const earned = resolveConfig({
      autonomy: { routeCreation: 'higher-bar' },
      routeCreationAutonomyEarned: true,
    });
    expect(reviewModeFor('route-set', passingEvals(0.95), earned)).toBe('autonomous');
  });

  it('a committed new route is born noindex (conservative; no probation graduation seam)', async () => {
    const store = new InMemoryEverStore();
    const policy = indexingPolicyForCreation(config);
    expect(policy.id).toBe('noindex-until-threshold');
    const entry = await commitGate(
      {
        proposal: proposal(),
        previewUrl: 'https://preview.ever.test/x',
        evals: passingEvals(0.95),
        decision: 'admit',
        reviewMode: 'autonomous',
      },
      store,
      { now: FIXED_NOW, indexing: policy },
    );
    expect(entry.indexing).toBe('noindex');
    // the conservative default never auto-promotes on engagement (a human/gated change does).
    expect(policy.promote(entry, { engagement: 1000, faithfulness: 0.99 })).toBe('noindex');
  });
});

describe('mode `probation` (DEFAULT): serves sooner, noindex-monitored until it proves out', () => {
  const config = DEFAULT_CONFIG; // the default IS probation

  it('still admitted at the STRICTER faithfulness bar (probation gates exposure, not truth)', async () => {
    expect(faithfulnessBarFor('route-set', config)).toBe(config.routeCreationFaithfulnessBar);
    // 0.75 < the stricter 0.8 bar → still rejected even under probation.
    const reject = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.75 }),
      config,
    });
    expect(reject.decision).toBe('reject');
    expect(reject.degradedTo?.reason).toBe('below-faithfulness-floor');
  });

  it('an admitted new route SERVES autonomously (no reviewed-PR wait)', async () => {
    const result = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.95 }),
      config,
    });
    expect(result.decision).toBe('admit');
    expect(result.reviewMode).toBe('autonomous');
  });

  it('the new route is born `noindex` on probation and graduates only after the engagement window', async () => {
    const store = new InMemoryEverStore();
    const policy = indexingPolicyForCreation(config);
    expect(policy.id).toBe('probation');

    const entry = await commitGate(
      {
        proposal: proposal(),
        previewUrl: 'https://preview.ever.test/x',
        evals: passingEvals(0.95),
        decision: 'admit',
        reviewMode: 'autonomous',
      },
      store,
      { now: FIXED_NOW, indexing: policy },
    );
    // born noindex-monitored (held out of the sitemap)...
    expect(entry.indexing).toBe('noindex');
    // ...still on probation below the window (no graduation yet)...
    expect(policy.promote(entry, { engagement: DEFAULT_PROBATION_MIN_ENGAGEMENT - 1, faithfulness: 0.9 })).toBe(
      'noindex',
    );
    // ...graduates to `index` once it clears the probation engagement window while still faithful.
    expect(policy.promote(entry, { engagement: DEFAULT_PROBATION_MIN_ENGAGEMENT, faithfulness: 0.9 })).toBe(
      'index',
    );
  });

  it('the probation WINDOW is configurable (autonomy.probationMinEngagement)', async () => {
    const tightConfig = resolveConfig({
      autonomy: { routeCreation: 'probation', probationMinEngagement: 50 },
    });
    const policy = indexingPolicyForCreation(tightConfig);
    const entry = {
      url: '/x',
      intent: 'x',
      groundingQuery: 'x',
      layout: { kit: 'html', islands: [] },
      origin: 'synthesis' as const,
      status: 'active' as const,
      indexing: 'noindex' as const,
    };
    // default window (10) would graduate, but this route needs 50 → still on probation at 20.
    expect(policy.promote(entry, { engagement: 20, faithfulness: 0.9 })).toBe('noindex');
    expect(policy.promote(entry, { engagement: 50, faithfulness: 0.9 })).toBe('index');
  });
});

describe('mode `same-as-edits`: a new route clears the SAME bar as an edit (fastest autonomy)', () => {
  const config = withMode('same-as-edits');

  it('route CREATION uses the plain floor bar (NOT the stricter route bar)', () => {
    expect(faithfulnessBarFor('route-set', config)).toBe(config.faithfulnessFloor);
    expect(faithfulnessBarFor('route-set', config)).toBeLessThan(config.routeCreationFaithfulnessBar);
  });

  it('a faithfulness that clears the floor but NOT the stricter bar is now ADMITTED for creation', async () => {
    // 0.75: >= floor 0.7. Under higher-bar/probation this rejects; under same-as-edits it ADMITS.
    const result = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.75 }),
      config,
    });
    expect(result.decision).toBe('admit');
  });

  it('review mode follows the edit (route-set trust) path — reviewed-PR unless route-set is trusted', () => {
    const evals = passingEvals(0.95);
    expect(reviewModeFor('route-set', evals, config)).toBe('reviewed-pr');
    const trusted = resolveConfig({
      autonomy: { routeCreation: 'same-as-edits' },
      autonomousDimensions: ['rendering', 'route-set'],
    });
    expect(reviewModeFor('route-set', evals, trusted)).toBe('autonomous');
  });

  it('a committed new route is born noindex (no probation hold under this mode)', () => {
    const policy = indexingPolicyForCreation(config);
    expect(policy.id).toBe('noindex-until-threshold');
  });
});

describe('EDITING an existing route is UNAFFECTED by the route-creation knob', () => {
  const evals = passingEvals(0.95);

  for (const mode of ['higher-bar', 'probation', 'same-as-edits'] as const) {
    it(`the edit (non-route-set) faithfulness bar is the plain floor under \`${mode}\``, () => {
      const config = withMode(mode);
      // every non-creation dimension uses the floor, regardless of the creation mode.
      for (const dim of ['ia-linking', 'composition', 'island', 'rendering'] as const) {
        expect(faithfulnessBarFor(dim, config)).toBe(config.faithfulnessFloor);
      }
    });

    it(`a trusted edit dimension (rendering) is autonomous under \`${mode}\`; an untrusted one is reviewed-PR`, () => {
      const config = withMode(mode);
      // `rendering` is in the default autonomousDimensions → autonomous, knob notwithstanding.
      expect(reviewModeFor('rendering', evals, config)).toBe('autonomous');
      // `composition` is NOT trusted by default → reviewed-PR, knob notwithstanding.
      expect(reviewModeFor('composition', evals, config)).toBe('reviewed-pr');
    });
  }

  it('an admitted RENDERING edit gates identically across all three creation modes', async () => {
    const decisions = await Promise.all(
      (['higher-bar', 'probation', 'same-as-edits'] as const).map(async (mode) => {
        const result = await gateProposal(
          proposal(),
          { preview: mockPreview(), evals: mockEvals({ faithfulness: 0.95 }), config: withMode(mode) },
          'rendering',
        );
        return { decision: result.decision, reviewMode: result.reviewMode };
      }),
    );
    // identical for every creation mode — the knob never touches the edit path.
    expect(decisions).toEqual([
      { decision: 'admit', reviewMode: 'autonomous' },
      { decision: 'admit', reviewMode: 'autonomous' },
      { decision: 'admit', reviewMode: 'autonomous' },
    ]);
  });
});
