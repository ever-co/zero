/**
 * @ever-zero/git-core — the deterministic `dataVersion` derivations (FR-008, NFR-007, §75.4, §8.1).
 *
 * `dataVersion(ref)` is the cache key the runtime builds on and the invalidation trigger: for a
 * fixed ref the hash MUST be stable across reads and clones; a fact-changing push MUST change it; it
 * MUST NOT depend on non-content metadata (clone path, mtime). Git already gives us exactly that — a
 * commit/tree OID is a content hash by construction.
 *
 * The three git-* adapters historically derived the hash three different ways, and each host's tests
 * assert its own scheme, so all three derivations are collected here as named functions rather than
 * unified into one (a single scheme would change behavior). Which one a data-plane uses is chosen by
 * its {@link import('./data-plane.js').DataVersionKind} at construction:
 *   - `'commit-oid'`   — the resolved commit OID directly (git-github's `dataVersionFromOid`).
 *   - `'tree-oid'`     — the resolved tree OID directly (git-gitlab's `dataVersionFromTreeOid`).
 *   - `'tree-sha256'`  — a SHA-256 digest OVER the tree OID (git-generic's `makeDataVersion`).
 */

import { createHash } from 'node:crypto';

import type { DataVersion as CoreDataVersion } from '@ever-zero/core';
import type { DataVersion } from './contract.js';

/**
 * Build the source-layer `DataVersion` for a ref from its resolved commit/tree OID, used directly.
 * `oid` is git's own content hash, so it is deterministic for the content and changes on any fact
 * change (FR-008). This is git-github's derivation (raw commit OID).
 */
export function dataVersionFromOid(ref: string, oid: string): DataVersion {
  return { ref, hash: oid };
}

/**
 * Build a `DataVersion` from a ref and the content-addressed TREE OID at that ref, used directly.
 * The tree OID is git's own content addressing (a recursive hash of the tree), so no extra digest is
 * required for correctness. This is git-gitlab's derivation (raw tree OID).
 */
export function dataVersionFromTreeOid(ref: string, treeOid: string): DataVersion {
  return { ref, hash: treeOid };
}

/**
 * Build a {@link DataVersion} from a ref and its TREE OID, run through a stable SHA-256 digest so the
 * hashing scheme is explicit and uniform regardless of the host's OID algorithm. Pure: no I/O. This
 * is git-generic's derivation (SHA-256 over the tree OID).
 */
export function makeDataVersion(ref: string, treeOid: string): DataVersion {
  const hash = createHash('sha256').update(treeOid, 'utf8').digest('hex');
  return { ref, hash };
}

/**
 * Collapse the `{ ref, hash }` form to the opaque `@ever-zero/core` `DataVersion` string that grounding
 * stamps each fact with (§75.3). The hash alone is the content-addressed identity; the ref is carried
 * separately by the GitProvider contract.
 */
export function toCoreDataVersion(version: DataVersion): CoreDataVersion {
  return version.hash;
}
