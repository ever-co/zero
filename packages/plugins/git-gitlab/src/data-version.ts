/**
 * Deterministic `dataVersion` (FR-008, NFR-007, §8.1, §75.4).
 *
 * The hash is derived from the resolved tree OID at a ref — the content identity of the tree —
 * so it is stable across repeated reads and across a fresh clone of the same ref, changes on any
 * fact-changing push, and does NOT depend on clone path or mtime (data-model "DataVersion").
 *
 * isomorphic-git's `resolveRef` + `readTree`/`writeTree` already give us a content-addressed tree
 * OID; we use it directly as the deterministic key. If a coarser whole-tree digest is needed, the
 * tree OID can be re-hashed — kept here as a single seam so the derivation stays in one place.
 *
 * TODO(M3): DONE — the shared `DataVersion` SHAPE now lives in `@ever-zero/git-core` (and is re-exported
 * via ./contract.js). The DERIVATION `dataVersionFromTreeOid` stays host-local BY DESIGN: it
 * differs from git-github's `dataVersionFromOid` (raw commit oid) and git-generic's SHA-256
 * `makeDataVersion`, so a single shared function would change behavior — intentionally not unified.
 */

import type { DataVersion } from './contract.js';

/**
 * Build a `DataVersion` from a ref and the content-addressed tree OID at that ref.
 * The tree OID IS the deterministic content hash (git's own content addressing), so no extra
 * digest pass is required for correctness; the field is named `hash` per the contract.
 */
export function dataVersionFromTreeOid(ref: string, treeOid: string): DataVersion {
  return { ref, hash: treeOid };
}
