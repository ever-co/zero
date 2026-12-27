/**
 * Mutation tests for ground-check.ts — the anti-thin-page guardrail's BOUNDARY + the
 * documented FAIL-CLOSED behaviour (ground-check.ts header §"Fail-CLOSED hardening").
 *
 * These assert the exact behaviours surviving mutants broke:
 *   - the faithfulness floor is INCLUSIVE: faithfulness EXACTLY AT the floor is VIABLE (mutant: `<`→`<=`);
 *   - a NON-FINITE judge score (NaN/Infinity) degrades to UNVIABLE — never masked as a perfect score
 *     (mutant: the `: 0` non-finite fallback flipped to `: 1`);
 *   - a THROWING faithfulness judge degrades to UNVIABLE — never masked as a perfect score
 *     (mutant: the catch `return 0` flipped to `return 1`);
 *   - a NON-ARRAY retrieval result is treated as NO backing data — never coerced to "1 ref"
 *     (mutant: `Array.isArray(refs) ? refs : []` flipped to `: [{}]`).
 *
 * The eval judge + grounding path are injected mocks (CON-001) — no model, no network.
 */

import { describe, expect, it } from 'vitest';
import { groundCheckCluster } from '../src/synthesis/ground-check.js';
import type { EvalHarness, GroundingPath } from '../src/contracts.js';
import { cluster, groundingWithRefs } from './helpers.js';

const FLOOR = 0.7;

/** An eval harness whose faithfulness judge returns a fixed (possibly non-finite) score. */
function fixedJudge(score: number): EvalHarness {
  return {
    async judgeFaithfulness() {
      return score;
    },
    async scoreProposal() {
      return { faithfulness: score, policy: 'pass', a11y: 'pass', linkIntegrity: 'pass' };
    },
  };
}

/** An eval harness whose faithfulness judge THROWS (a real, fallible backend exploding). */
function throwingJudge(): EvalHarness {
  return {
    async judgeFaithfulness(): Promise<never> {
      throw new Error('faithfulness backend exploded');
    },
    async scoreProposal() {
      return { faithfulness: 0, policy: 'fail', a11y: 'fail', linkIntegrity: 'fail' };
    },
  };
}

/** A grounding path that returns a NON-array (a malformed backend response). */
function nonArrayGrounding(value: unknown): GroundingPath {
  return { retrieve: async () => value as readonly unknown[] };
}

/** A grounding path whose retrieve THROWS (a real retrieval backend failing). */
function throwingGrounding(): GroundingPath {
  return {
    async retrieve(): Promise<never> {
      throw new Error('retrieval backend down');
    },
  };
}

describe('ground-check — floor boundary (mutation: < vs <=)', () => {
  it('faithfulness EXACTLY AT the floor is VIABLE (the floor is inclusive, not exclusive)', async () => {
    const check = await groundCheckCluster(cluster({ candidateIntent: 'at-floor' }), {
      grounding: groundingWithRefs([{ id: 'a' }, { id: 'b' }]),
      evals: fixedJudge(FLOOR), // score === floor must clear (>= floor ⇒ viable, §8.1)
      faithfulnessFloor: FLOOR,
    });
    expect(check.canAnswerFaithfully).toBe(true);
    expect(check.faithfulness).toBe(FLOOR);
    expect(check.groundingQuery).toBe('at-floor');
  });

  it('faithfulness one epsilon BELOW the floor is UNVIABLE (the boundary is real)', async () => {
    const check = await groundCheckCluster(cluster({ candidateIntent: 'below-floor' }), {
      grounding: groundingWithRefs([{ id: 'a' }]),
      evals: fixedJudge(FLOOR - 0.0001),
      faithfulnessFloor: FLOOR,
    });
    expect(check.canAnswerFaithfully).toBe(false);
    expect(check.faithfulness).toBeCloseTo(FLOOR - 0.0001, 5);
  });
});

describe('ground-check — fail-closed scoring (mutation: 0-fallback flipped to 1)', () => {
  it('a NON-FINITE judge score (NaN) degrades to UNVIABLE — never masked as a perfect score', async () => {
    const check = await groundCheckCluster(cluster({ candidateIntent: 'nan-score' }), {
      grounding: groundingWithRefs([{ id: 'a' }]),
      evals: fixedJudge(Number.NaN),
      faithfulnessFloor: FLOOR,
    });
    // NaN must be treated as 0 (below floor) — a corrupt score can never become a shipped page.
    expect(check.canAnswerFaithfully).toBe(false);
    expect(check.faithfulness).toBe(0);
  });

  it('an INFINITE judge score also degrades to UNVIABLE (non-finite ⇒ 0)', async () => {
    const check = await groundCheckCluster(cluster({ candidateIntent: 'inf-score' }), {
      grounding: groundingWithRefs([{ id: 'a' }]),
      evals: fixedJudge(Number.POSITIVE_INFINITY),
      faithfulnessFloor: FLOOR,
    });
    expect(check.canAnswerFaithfully).toBe(false);
    expect(check.faithfulness).toBe(0);
  });

  it('a THROWING faithfulness judge degrades to UNVIABLE — never masked as a perfect score', async () => {
    const check = await groundCheckCluster(cluster({ candidateIntent: 'judge-throws' }), {
      grounding: groundingWithRefs([{ id: 'a' }, { id: 'b' }]),
      evals: throwingJudge(),
      faithfulnessFloor: FLOOR,
    });
    expect(check.canAnswerFaithfully).toBe(false);
    expect(check.faithfulness).toBe(0); // catch ⇒ 0, which is below any positive floor
  });
});

describe('ground-check — fail-closed retrieval (mutation: non-array fallback flipped to [{}])', () => {
  it('a NON-ARRAY retrieval result is treated as NO backing data (not "1 ref")', async () => {
    const check = await groundCheckCluster(cluster({ candidateIntent: 'malformed-refs' }), {
      grounding: nonArrayGrounding({ not: 'an array' }),
      evals: fixedJudge(0.99), // even a high judge cannot rescue: there is nothing to judge
      faithfulnessFloor: FLOOR,
    });
    expect(check.canAnswerFaithfully).toBe(false);
    expect(check.faithfulness).toBeUndefined(); // judge is never consulted with no real refs
  });

  it('a null retrieval result is also treated as NO backing data', async () => {
    const check = await groundCheckCluster(cluster({ candidateIntent: 'null-refs' }), {
      grounding: nonArrayGrounding(null),
      evals: fixedJudge(0.99),
      faithfulnessFloor: FLOOR,
    });
    expect(check.canAnswerFaithfully).toBe(false);
    expect(check.faithfulness).toBeUndefined();
  });

  it('a THROWING retrieval path degrades to no-backing-data (never surfaces the error as a page)', async () => {
    const check = await groundCheckCluster(cluster({ candidateIntent: 'retrieval-down' }), {
      grounding: throwingGrounding(),
      evals: fixedJudge(0.99),
      faithfulnessFloor: FLOOR,
    });
    expect(check.canAnswerFaithfully).toBe(false);
    expect(check.faithfulness).toBeUndefined();
  });
});
