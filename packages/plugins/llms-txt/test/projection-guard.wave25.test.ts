/**
 * Mutation tests for the llms-txt provenance/injection guard (projection.ts) — the
 * security-critical seam (§5, FR-014). These lock the adversarial-input BOUNDS and the ungrounded-body
 * marker set that the existing suite documents but does not exercise:
 *
 *   - the ARRAY-length cap (maxArrayLength = 256): a giant array is truncated, not walked whole
 *     (mutation: `value.slice(0, max).map(...)` -> `value.map(...)` removed the bound);
 *   - the RECURSION-depth bound (maxDepth = 8): a sub-tree past the limit is DROPPED to `undefined`,
 *     never walked forever (mutation: `depth > maxDepth` relaxed never drops the deep sub-tree);
 *   - the UNGROUNDED-body markers include the Unicode line/paragraph separators U+2028 / U+2029, not
 *     just ASCII control bytes (mutation: dropping them from the marker class lets a body carrying a
 *     separator — a classic JS-string injection vector — pass as "grounded").
 */

import { describe, expect, it } from 'vitest';
import { provenanceGuard, UngroundedProjectionError } from '../src/projection.js';
import type { Projection } from '../src/types.js';

describe('sanitizeInbound — array-length cap (mutation: slice bound removed)', () => {
  it('truncates an over-long array to the 256-element cap (adversarial payload bound)', () => {
    const huge = Array.from({ length: 1000 }, (_v, i) => `item-${i}`);
    const clean = provenanceGuard.sanitizeInbound({ list: huge }) as { list: string[] };
    expect(clean.list).toHaveLength(256); // capped, not walked whole
    expect(clean.list[0]).toBe('item-0');
    expect(clean.list[255]).toBe('item-255');
  });

  it('keeps an array AT or under the cap intact', () => {
    const exact = Array.from({ length: 256 }, (_v, i) => i);
    const clean = provenanceGuard.sanitizeInbound({ list: exact }) as { list: number[] };
    expect(clean.list).toHaveLength(256);
  });
});

describe('sanitizeInbound — recursion-depth bound (mutation: depth limit relaxed)', () => {
  it('DROPS a sub-tree nested past the depth limit to undefined (not walked indefinitely)', () => {
    // Build a chain deeper than maxDepth (8). The leaf sits past the bound and must be dropped.
    let deep: Record<string, unknown> = { leaf: 'reached-the-bottom' };
    for (let i = 0; i < 20; i++) deep = { next: deep };

    const clean = provenanceGuard.sanitizeInbound(deep) as Record<string, unknown>;

    // Walk down following `.next`; somewhere at/under the bound the chain must terminate in `undefined`
    // rather than continuing all the way to the original leaf string.
    let cursor: unknown = clean;
    let depth = 0;
    while (cursor && typeof cursor === 'object' && 'next' in (cursor as Record<string, unknown>)) {
      cursor = (cursor as Record<string, unknown>).next;
      depth += 1;
      if (depth > 50) break; // safety: a relaxed bound would loop far past maxDepth
    }
    // The deepest retained node's `next` was dropped to undefined (the bound fired); we never reached
    // the original leaf, and the descent stopped within a bounded number of levels.
    expect(cursor).toBeUndefined();
    expect(depth).toBeLessThanOrEqual(10); // ~maxDepth, not the full 20 levels
  });
});

describe('assertGrounded — ungrounded-body markers include U+2028 / U+2029 (mutation: markers dropped)', () => {
  const LINE_SEP = String.fromCharCode(0x2028);
  const PARA_SEP = String.fromCharCode(0x2029);

  function bodyWith(ch: string): Projection {
    return { audience: 'agent-markdown', contentType: 'text/markdown', body: `# Acme${ch}roster` };
  }

  it('rejects a body carrying a U+2028 LINE SEPARATOR (a grounded serializer never emits one)', () => {
    expect(() => provenanceGuard.assertGrounded(bodyWith(LINE_SEP))).toThrow(UngroundedProjectionError);
  });

  it('rejects a body carrying a U+2029 PARAGRAPH SEPARATOR', () => {
    expect(() => provenanceGuard.assertGrounded(bodyWith(PARA_SEP))).toThrow(UngroundedProjectionError);
  });

  it('still ACCEPTS a clean fact-only body that contains ordinary newlines (allowed whitespace)', () => {
    const clean: Projection = {
      audience: 'agent-markdown',
      contentType: 'text/markdown',
      body: '# Acme\n- [Jobs](/jobs)\n- [About](/about)',
    };
    expect(() => provenanceGuard.assertGrounded(clean)).not.toThrow();
  });
});
