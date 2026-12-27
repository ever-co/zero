/**
 * normalizeNeeds (053 T005; FR-012/FR-021; census GAP 2; invariant I6).
 *
 * Every observed corpus shape maps to ONE CanonicalNeeds: `net`↔`network` merged, `fs`↔
 * `filesystem` (string + {path,mode}) normalized to object form, `storage` preserved, and a
 * per-leg `publish` block lifted into `legs`. The raw block rides alongside for audit.
 */

import { describe, expect, it } from 'vitest';
import { normalizeNeeds } from '../src/index.js';

describe('normalizeNeeds (053 FR-012/FR-021)', () => {
  it('merges net ∪ network and normalizes both filesystem shapes to {path, mode}', () => {
    const canonical = normalizeNeeds({
      needs: {
        net: ['github.com'],
        network: ['api.cloudflare.com', 'github.com'],
        fs: ['ever.output', { path: '.ever/state', mode: 'ro' }],
        filesystem: ['.ever/output/cloudflare'],
        secrets: ['CF_API_TOKEN'],
      },
    });
    // dedupe, first-seen order — deterministic (invariant I10).
    expect(canonical.network).toEqual(['github.com', 'api.cloudflare.com']);
    expect(canonical.filesystem).toEqual([
      { path: 'ever.output', mode: 'rw' }, // a string entry becomes { path, mode: 'rw' }
      { path: '.ever/state', mode: 'ro' }, // an authored mode is preserved
      { path: '.ever/output/cloudflare', mode: 'rw' },
    ]);
    expect(canonical.secrets).toEqual(['CF_API_TOKEN']);
  });

  it('preserves the non-standard storage hint verbatim', () => {
    const canonical = normalizeNeeds({ needs: { storage: 'unstorage' } });
    expect(canonical.storage).toBe('unstorage');
  });

  it('lifts a per-leg publish block into legs (FR-021)', () => {
    const canonical = normalizeNeeds({
      needs: {
        net: ['api.openai.com'],
        publish: { secrets: ['GITHUB_TOKEN'], network: ['uploads.github.com'] },
      },
    });
    expect(Object.keys(canonical.legs)).toEqual(['publish']);
    expect(canonical.legs['publish']!.secrets).toEqual(['GITHUB_TOKEN']);
    expect(canonical.legs['publish']!.network).toEqual(['uploads.github.com']);
    // The base secrets are NOT polluted by the leg (a host shows "required only on publish").
    expect(canonical.secrets).toEqual([]);
  });

  it('yields the empty canonical read for a manifest with no needs, keeping the raw block', () => {
    const canonical = normalizeNeeds({});
    expect(canonical.network).toEqual([]);
    expect(canonical.filesystem).toEqual([]);
    expect(canonical.secrets).toEqual([]);
    expect(canonical.legs).toEqual({});
    expect(canonical.raw).toEqual({});
  });
});
