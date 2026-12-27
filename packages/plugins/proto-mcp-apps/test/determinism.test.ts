/**
 * determinism.test.ts — byte-identical bundle for fixed (intent,data-version,kit,seed) (acceptance #11).
 * FR-012, NFR-002, quickstart §8.
 */
import { describe, expect, it } from 'vitest';
import { projectMcpApp } from '../src/project-ui-resource.js';
import { bundleCacheKey, cacheKeyParts } from '../src/determinism/cache-key.js';
import { input } from './fixtures/index.js';

describe('determinism — the static bundle', () => {
  it('two projections of a fixed input are byte-identical (acceptance #11, FR-012)', () => {
    const a = projectMcpApp(input);
    const b = projectMcpApp(input);
    expect(a.text).toBe(b.text);
    expect(a.uri).toBe(b.uri);
    expect(JSON.stringify(a._meta)).toBe(JSON.stringify(b._meta));
  });

  it('pins the bundle as a golden snapshot (FR-012)', () => {
    const a = projectMcpApp(input);
    expect(a.text).toMatchSnapshot();
  });

  it('keys the static bundle on intent+data-version+kit+seed only (NFR-002)', () => {
    const parts = cacheKeyParts(input);
    expect(parts).toEqual({
      intent: 'jobs-board',
      dataVersion: 'v42',
      kit: 'kit-html@1.0.0',
      seed: 'seed-1',
    });
    // No per-session bridge field (session id, handshake) appears in the key.
    expect(JSON.stringify(parts)).not.toContain('session');
  });

  it('a different seed yields a different key + uri (FR-012)', () => {
    const a = projectMcpApp(input);
    const b = projectMcpApp({ ...input, seed: 'seed-2' });
    expect(bundleCacheKey(input)).not.toBe(bundleCacheKey({ ...input, seed: 'seed-2' }));
    expect(a.uri).not.toBe(b.uri);
  });

  // Cache-key boundary (was TODO(M-clarify-D7)): the projection-layer key FIELDS are pinned here; the
  // external-URL field (the fetched-content hash) is folded in for an external bundle (governance,
  // see external-ui-resolve.test.ts). The 010 cache's own encoding is confirmed at
  // integration; nothing in that layer changes the field set this module owns.
});
