/**
 * Deterministic dataVersion (FR-008, NFR-007, AC-1, AC-7).
 *
 * dataVersion is derived directly from the resolved commit/tree oid — git's own content hash. For
 * a fixed ref the hash is stable; a fact-changing push yields a different hash so downstream caches
 * invalidate. `toCoreDataVersion` collapses `{ ref, hash }` to the opaque `@ever-zero/core` form.
 */
import { describe, expect, it } from 'vitest';

import { dataVersionFromOid, toCoreDataVersion } from '../src/data-version.js';

const OID_A = 'a'.repeat(40);
const OID_B = 'b'.repeat(40);

describe('dataVersionFromOid (FR-008)', () => {
  it('stamps the ref + oid as { ref, hash }', () => {
    expect(dataVersionFromOid('refs/heads/main', OID_A)).toEqual({
      ref: 'refs/heads/main',
      hash: OID_A,
    });
  });

  it('is DETERMINISTIC: same ref+oid ⇒ identical stamp (cache-key stability, AC-1)', () => {
    expect(dataVersionFromOid('main', OID_A)).toEqual(dataVersionFromOid('main', OID_A));
  });

  it('CHANGES when the oid changes — a fact-changing push invalidates the cache (AC-7)', () => {
    const before = dataVersionFromOid('main', OID_A);
    const after = dataVersionFromOid('main', OID_B);
    expect(after.hash).not.toBe(before.hash);
  });
});

describe('toCoreDataVersion (§75.3)', () => {
  it('collapses to the opaque hash string — the content-addressed identity', () => {
    expect(toCoreDataVersion({ ref: 'main', hash: OID_A })).toBe(OID_A);
  });
});
