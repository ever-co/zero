/**
 * @ever-zero/git-generic — deterministic `dataVersion` derivation (FR-008, NFR-007, §8.1).
 *
 * `dataVersion(ref)` is the deterministic content hash of the repo TREE at a ref. It is the cache
 * key the runtime builds on and the invalidation trigger:
 *   - STABLE across repeated reads and across a fresh clone of the same ref (determinism), and
 *   - it CHANGES whenever a fact-changing commit/push lands (cache invalidation), and
 *   - it MUST NOT depend on non-content metadata (clone path, mtime).
 *
 * We derive the hash from the resolved commit's TREE OID — git's tree object id is itself a
 * content hash of the tree (recursively of every blob + subtree), so two clones of the same ref
 * yield the same tree OID, and any fact change produces a new tree OID. We hash the tree OID (not
 * the commit OID) so that an empty, no-op commit that does not change the tree does not change the
 * dataVersion — the cache stays valid when nothing the runtime grounds on actually changed.
 */

import { createHash } from 'node:crypto';

import type { DataVersion } from './contract.js';

/**
 * Build a {@link DataVersion} from a resolved ref and its tree OID. The `hash` is a stable digest
 * over the tree OID — content-addressed, path/mtime-independent. Pure: no I/O.
 *
 * @param ref     the resolved ref the read was taken at (e.g. 'refs/heads/main' or a commit sha)
 * @param treeOid the git tree object id at that ref (a recursive content hash of the tree)
 */
export function makeDataVersion(ref: string, treeOid: string): DataVersion {
  // The tree OID is already content-addressed; we still run it through a stable digest so the
  // hashing scheme is explicit and uniform across providers (a host could change its OID algorithm).
  const hash = createHash('sha256').update(treeOid, 'utf8').digest('hex');
  return { ref, hash };
}
