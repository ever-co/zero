/**
 * Capability gate (FR-003/FR-005). A control-plane op MUST refuse cleanly when its flag is
 * absent — never silently no-op or partially perform (data-model "Capability" validation,
 * defense in depth: the caller checks AND the provider enforces).
 *
 * TODO(M3): realized — `capabilitySet` / `hasCapability` / `requireCapability` are byte-identical
 * across every git-* adapter, so they now live in `@ever-zero/git-core` and are RE-EXPORTED here. Every
 * name a consumer imports from `@ever-zero/git-gitlab` (and `./capability.js`) is unchanged; GitLab has
 * no host-specific capability constant, so this module is a pure re-export.
 *
 * Closed vs open capability vocabulary (research.md D3): the MVP treats the set as
 * closed-with-extensibility — an unknown token may be advertised but core callers ignore it.
 */

export { capabilitySet, hasCapability, requireCapability } from '@ever-zero/git-core';
