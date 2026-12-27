/**
 * cache-key-consistency.test.ts — the additive `assertCacheKeyConsistent` guard (NFR-004).
 *
 * The grounding is authoritative for the cache key so all four projections share it. A mis-wired
 * projector whose plan.meta disagrees with the grounding would cache under a key the human-HTML
 * cache never looks up — silently defeating cross-projection sharing. This guard surfaces that.
 * Opt-in: derivation does NOT call it implicitly (cacheKeyParts/bundleCacheKey are unchanged).
 */
import { describe, expect, it } from 'vitest';
import {
  assertCacheKeyConsistent,
  bundleCacheKey,
  cacheKeyParts,
  CacheKeyMismatchError,
} from '../src/determinism/cache-key.js';
import { input } from './fixtures/index.js';
import type { McpAppsProjectionInput } from '../src/types.js';

describe('assertCacheKeyConsistent', () => {
  it('accepts a plan whose meta agrees with the grounding (no throw)', () => {
    expect(() => assertCacheKeyConsistent(input)).not.toThrow();
  });

  it('accepts a plan with no meta at all (the grounding stands alone)', () => {
    const noMeta: McpAppsProjectionInput = { ...input, plan: { ...input.plan, meta: undefined } };
    expect(() => assertCacheKeyConsistent(noMeta)).not.toThrow();
  });

  it('throws when plan.meta.intent disagrees with grounding.intent (NFR-004)', () => {
    const drift: McpAppsProjectionInput = {
      ...input,
      plan: { ...input.plan, meta: { intent: 'other-intent', dataVersion: 'v42', seed: 'seed-1' } },
    };
    expect(() => assertCacheKeyConsistent(drift)).toThrow(CacheKeyMismatchError);
    expect(() => assertCacheKeyConsistent(drift)).toThrow(/intent/);
  });

  it('throws when plan.meta.dataVersion disagrees with grounding.dataVersion (NFR-004)', () => {
    const drift: McpAppsProjectionInput = {
      ...input,
      plan: {
        ...input.plan,
        meta: { intent: 'jobs-board', dataVersion: 'v99', seed: 'seed-1' },
      },
    };
    expect(() => assertCacheKeyConsistent(drift)).toThrow(/dataVersion/);
  });

  it('does not change the derived key (the assertion is a separate, opt-in check)', () => {
    // The key derivation remains a pure function of the grounding/seed/kit — unchanged.
    const parts = cacheKeyParts(input);
    expect(parts.intent).toBe('jobs-board');
    expect(bundleCacheKey(input)).toContain('jobs-board');
  });
});
