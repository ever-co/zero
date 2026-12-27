/**
 * selectionKeyFor (053 T009; FR-004; census GAP 8; invariants I8/I9).
 *
 * Pins: authored `ever.selectionKey` wins; else the kernel SELECTION_LAYERS registry maps a
 * provides ref id to its LAYER KEY; a `@ever-zero/plugin` cosmetic-mirror `*Ref` id is NEVER a key
 * source for the five runtime/layout/governance/materialize/channel seams.
 */

import { describe, expect, it } from 'vitest';
import { selectionKeyFor } from '../src/index.js';

describe('selectionKeyFor (053 FR-004, GAP 8)', () => {
  it('authored ever.selectionKey wins over everything', () => {
    expect(
      selectionKeyFor({ name: '@ever-zero/git-github', provides: ['ever.git'], selectionKey: 'scm' }),
    ).toBe('scm');
  });

  it('maps a provides ref id through the registry (layer key ≠ token id)', () => {
    expect(selectionKeyFor({ name: '@ever-zero/whatever', provides: ['ever.deploy'] })).toBe('deploy');
    expect(selectionKeyFor({ name: '@ever-zero/whatever', provides: ['ever.secrets'] })).toBe('secrets');
    // The REAL runtime token maps to the `runtime` layer key.
    expect(selectionKeyFor({ name: '@ever-zero/whatever', provides: ['@ever-zero/core:agent-runtime'] })).toBe(
      'runtime',
    );
  });

  it('NEVER derives a key from a cosmetic-mirror ref id (I8) — the five seams', () => {
    // A manifest declaring the MIRROR ids resolves NO key from them: `ever.runtime` is not the
    // token the kernel resolves (the real one is @ever-zero/core:agent-runtime).
    expect(selectionKeyFor({ name: '@ever-zero/zzz', provides: ['ever.runtime'] })).toBeUndefined();
    expect(selectionKeyFor({ name: '@ever-zero/zzz', provides: ['ever.layout'] })).toBeUndefined();
    expect(selectionKeyFor({ name: '@ever-zero/zzz', provides: ['ever.governance'] })).toBeUndefined();
    expect(selectionKeyFor({ name: '@ever-zero/zzz', provides: ['ever.channel'] })).toBeUndefined();
    // A runtime PLUGIN still resolves its key — from the NAME-PREFIX heuristic, not the mirror id.
    expect(selectionKeyFor({ name: '@ever-zero/plugin-runtime-eve', provides: ['ever.runtime'] })).toBe(
      'runtime',
    );
    // `ever.materialize` is the one mirror the kernel genuinely resolves (resolve-materialize.ts):
    // it maps through the REGISTRY entry — the key comes from the registry, never the id string.
    expect(selectionKeyFor({ name: '@ever-zero/zzz', provides: ['ever.materialize'] })).toBe('materialize');
  });

  it('pure contributions fall to the extensions gate; unrecognizable ⇒ undefined', () => {
    expect(selectionKeyFor({ name: '@ever-zero/acme-thing', contributes: ['ever.protocol'] })).toBe(
      'extensions',
    );
    expect(selectionKeyFor({ name: '@ever-zero/acme-thing' })).toBeUndefined();
  });
});
