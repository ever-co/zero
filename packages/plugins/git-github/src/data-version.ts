/**
 * @ever-zero/git-github — the deterministic `dataVersion` (FR-008, NFR-007, §75.4, §8.1).
 *
 * The cache key + invalidation invariant: for a fixed ref the hash MUST be stable across reads
 * and clones; a fact-changing push MUST change it; it MUST NOT depend on non-content metadata
 * (clone path, mtime). Git already gives us exactly this: the COMMIT SHA the ref resolves to
 * (and, more precisely, the tree OID under it) is a content hash by construction. So `dataVersion`
 * is derived directly from the resolved commit/tree oid — no extra hashing needed, and identical
 * facts always yield an identical stamp.
 *
 * `@ever-zero/core` models a `DataVersion` as an opaque string (the commit/tree oid); the source-layer
 * contract models it as `{ ref, hash }`. We expose both: `{ ref, hash }` for the GitProvider
 * contract, and `toCoreDataVersion` for the `@ever-zero/core` opaque form grounding stamps facts with.
 *
 * Realized as a SPLIT (the M3 extraction is DONE): the shared `DataVersion` SHAPE was extracted to
 * `@ever-zero/git-core` and is re-exported via ./contract.js. The DERIVATION below stays host-local:
 * `dataVersionFromOid` (raw commit oid) and `toCoreDataVersion` (bridges to `@ever-zero/core`'s opaque
 * form) differ from git-gitlab's `dataVersionFromTreeOid` and git-generic's SHA-256 `makeDataVersion`,
 * so merging the derivation would change behavior. Kept host-local here unchanged.
 */

import type { DataVersion as CoreDataVersion } from '@ever-zero/core';
import type { DataVersion } from './contract.js';

/**
 * Build the source-layer `DataVersion` for a ref from its resolved commit/tree oid.
 * `oid` is git's own content hash (a 40-char hex sha-1, or sha-256 on newer repos), so it is
 * deterministic for the content and changes on any fact change (FR-008).
 */
export function dataVersionFromOid(ref: string, oid: string): DataVersion {
  return { ref, hash: oid };
}

/**
 * Collapse the `{ ref, hash }` form to the opaque `@ever-zero/core` `DataVersion` string that grounding
 * stamps each fact with (§75.3). The hash alone is the content-addressed identity; the ref is
 * carried separately by the GitProvider contract.
 */
export function toCoreDataVersion(version: DataVersion): CoreDataVersion {
  return version.hash;
}
