/**
 * Mutation tests for deterministic-gate.ts — the heading-order rule's FIRST-HEADING guard.
 *
 * The rule only flags FORWARD skips BETWEEN headings (`prev !== 0 && level > prev + 1`). The
 * `prev !== 0` guard means the FIRST heading on a page has no predecessor to skip from — so a page
 * whose first (and only) heading is an h2/h3 (a kit fragment that legitimately starts deeper than h1)
 * must PASS the heading-order rule. The existing rules suite covers h1→h3 skips and monotonic order
 * but never the start-deep case; dropping the `prev !== 0` guard (mutation) would falsely flag a page
 * that opens at h2 as "jumped from h0 to h2". This locks that boundary.
 */

import { describe, expect, it } from 'vitest';
import { defaultA11yChecker } from '../src/gate/deterministic-gate.js';

/** The heading-order violations (if any) for a fragment. */
function headingViolations(html: string): string {
  return defaultA11yChecker
    .check(html)
    .violations.filter((v) => v.startsWith('heading-order'))
    .join(' ');
}

describe('deterministic-gate · heading-order first-heading guard (mutation: drop `prev !== 0`)', () => {
  it('a page that STARTS at h2 (no preceding h1) is NOT a heading-order violation', () => {
    // First heading has no predecessor: the rule must not invent a jump "from h0".
    expect(headingViolations('<section><h2>Section title</h2><p>body</p></section>')).toBe('');
  });

  it('a page that STARTS at h3 is also fine (a deep kit fragment)', () => {
    expect(headingViolations('<h3>Deep fragment heading</h3>')).toBe('');
  });

  it('but a FORWARD SKIP BETWEEN two headings (h2 → h4) is still flagged', () => {
    expect(headingViolations('<h2>A</h2><h4>B</h4>')).toMatch(/heading jumped from h2 to h4/);
  });

  it('a page that starts at h2 then descends by one (h2 → h3) stays clean', () => {
    expect(headingViolations('<h2>A</h2><h3>B</h3>')).toBe('');
  });
});
