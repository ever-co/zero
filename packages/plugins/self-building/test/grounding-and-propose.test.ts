/**
 * GROUNDING-CHECK + PROPOSE-OR-GAP — the load-bearing anti-thin-page guardrail.
 *
 * spec-028 Acceptance Scenario 4 (FR-005/006): a cluster the REAL grounding data can answer
 *   faithfully → a genuinely new GROUNDED route proposal (url + intent + grounding query + layout).
 * spec-028 Acceptance Scenario 5 (FR-007): a cluster the grounding data CANNOT back → a logged
 *   CONTENT GAP, and NO route / NO page — the system never emits a thin / template-injection page.
 *
 * The grounding path and the faithfulness judge are injected mocks (CON-001) — no model, no
 * retrieval backend, no network is touched.
 */

import { describe, expect, it } from 'vitest';
import { groundCheckCluster } from '../src/synthesis/ground-check.js';
import { gapFromCheck, proposeOrGap, urlForIntent } from '../src/synthesis/propose.js';
import { isContentGap, isRouteProposal } from '../src/contracts.js';
import type { RouteManifest } from '../src/contracts.js';
import {
  cluster,
  emptyGrounding,
  groundingWithRefs,
  isGap,
  ledgerEntry,
  mockEvals,
} from './helpers.js';

const FLOOR = 0.7;

describe('ground-check: the decisive yes/no against the real grounding data (FR-005)', () => {
  it('VIABLE: refs returned AND faithfulness >= floor', async () => {
    const evals = mockEvals({ faithfulness: 0.9 });
    const check = await groundCheckCluster(cluster({ candidateIntent: 'remote react jobs' }), {
      grounding: groundingWithRefs([{ id: 'job-1' }, { id: 'job-2' }]),
      evals,
      faithfulnessFloor: FLOOR,
    });
    expect(check.canAnswerFaithfully).toBe(true);
    expect(check.groundingQuery).toBe('remote react jobs');
    expect(check.faithfulness).toBe(0.9);
    // The judge was actually consulted (the eval harness is the consumed seam).
    expect(evals.judged).toContain('remote react jobs');
  });

  it('UNVIABLE (no data): grounding returns an empty set → not faithful, judge not even consulted', async () => {
    const evals = mockEvals({ faithfulness: 0.99 });
    const check = await groundCheckCluster(cluster({ candidateIntent: 'unicorn farms near me' }), {
      grounding: emptyGrounding,
      evals,
      faithfulnessFloor: FLOOR,
    });
    expect(check.canAnswerFaithfully).toBe(false);
    expect(check.faithfulness).toBeUndefined();
    expect(evals.judged).toHaveLength(0); // no point judging when there is nothing to judge
  });

  it('UNVIABLE (thin data): refs exist but faithfulness < floor → degrade, do not ship', async () => {
    const check = await groundCheckCluster(cluster({ candidateIntent: 'react jobs' }), {
      grounding: groundingWithRefs([{ id: 'sparse' }]),
      evals: mockEvals({ faithfulness: 0.4 }),
      faithfulnessFloor: FLOOR,
    });
    expect(check.canAnswerFaithfully).toBe(false);
    expect(check.faithfulness).toBe(0.4); // recorded, so the reason can be distinguished downstream
  });
});

describe('propose-or-gap: viable demand → a grounded route proposal (FR-006)', () => {
  it('emits a route carrying EXACTLY url + intent + grounding query + layout (asserts no facts)', () => {
    const result = proposeOrGap({
      cluster: cluster({ candidateIntent: 'remote react jobs', weight: 12 }),
      canAnswerFaithfully: true,
      groundingQuery: 'remote react jobs',
      faithfulness: 0.9,
    });
    expect(isRouteProposal(result)).toBe(true);
    if (isGap(result)) throw new Error('expected a route proposal for viable demand');
    expect(result.url).toBe('/remote-react-jobs');
    expect(result.intent).toBe('remote react jobs');
    expect(result.groundingQuery).toBe('remote react jobs');
    expect(result.layout.islands).toContain('directory-index');
    // provenance is carried; no asserted facts/claims live on the proposal (Principle 5, NFR-001).
    expect(result.sourceCluster.weight).toBe(12);
  });

  it('urlForIntent yields a stable crawlable URL (Principle 11)', () => {
    expect(urlForIntent('Remote React Jobs')).toBe('/remote-react-jobs');
  });

  it('reconciles against the manifest: a URL that already exists is NOT re-proposed (edge case)', () => {
    const manifest: RouteManifest = {
      version: 'v1',
      routes: [
        {
          url: '/remote-react-jobs',
          intent: 'remote react jobs',
          groundingQuery: 'remote react jobs',
          layout: { kit: 'html', islands: ['directory-index'] },
          origin: 'genesis',
          status: 'active',
        },
      ],
    };
    const result = proposeOrGap(
      {
        cluster: cluster({ candidateIntent: 'remote react jobs', weight: 9 }),
        canAnswerFaithfully: true,
        groundingQuery: 'remote react jobs',
        faithfulness: 0.9,
      },
      { manifest },
    );
    // It grows the MISSING set, not the existing one: the overlap is recorded as a gap, not a route.
    expect(isContentGap(result)).toBe(true);
    if (!isGap(result)) throw new Error('expected the overlap to degrade to a gap');
    expect(result.exemplars).toContain('url-collision-with-existing-route');
  });
});

describe('propose-or-gap: unviable demand → a logged content gap, never a thin page (FR-007/017)', () => {
  it('NO data → a no-backing-data content gap that carries the real demand + exemplars', () => {
    const c = cluster({
      candidateIntent: 'unicorn farms',
      weight: 8,
      members: [ledgerEntry({ intent: 'unicorn farms', count: 8, exemplars: ['unicorn farms', 'where to buy a unicorn'] })],
    });
    const result = proposeOrGap({ cluster: c, canAnswerFaithfully: false });
    expect(isRouteProposal(result)).toBe(false);
    expect(isContentGap(result)).toBe(true);
    if (!isGap(result)) throw new Error('expected a content gap for unbacked demand');
    expect(result.reason).toBe('no-backing-data');
    expect(result.demand).toBe(8); // the underlying demand stays observable for the operator
    expect(result.exemplars.length).toBeGreaterThan(0);
    // The guardrail: a gap is NOT a route and NOT a page — it carries no url/layout.
    expect(result).not.toHaveProperty('url');
    expect(result).not.toHaveProperty('layout');
  });

  it('thin data (faithfulness recorded but below floor) → a below-faithfulness-floor gap', () => {
    const c = cluster({ candidateIntent: 'react jobs', weight: 6 });
    const result = proposeOrGap({ cluster: c, canAnswerFaithfully: false, faithfulness: 0.4 });
    expect(isGap(result)).toBe(true);
    if (!isGap(result)) throw new Error('expected a gap');
    expect(result.reason).toBe('below-faithfulness-floor');
  });

  it('gapFromCheck distinguishes "no data at all" from "data exists but too thin"', () => {
    const noData = gapFromCheck({ cluster: cluster({ candidateIntent: 'x' }), canAnswerFaithfully: false });
    const thin = gapFromCheck({
      cluster: cluster({ candidateIntent: 'y' }),
      canAnswerFaithfully: false,
      faithfulness: 0.3,
    });
    expect(noData.reason).toBe('no-backing-data');
    expect(thin.reason).toBe('below-faithfulness-floor');
  });
});
