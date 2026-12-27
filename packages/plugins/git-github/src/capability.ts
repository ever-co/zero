/**
 * @ever-zero/git-github — CapabilitySet helpers + the refuse-on-unsupported guard (FR-005).
 *
 * A caller is supposed to test membership before a control-plane op, but the PROVIDER must also
 * enforce it (defense in depth, FR-005). `assertCapable` is the single chokepoint every
 * control-plane method routes through, so an absent flag is a clean throw, never a partial op.
 *
 * Realized (the M3 split is DONE): the byte-identical `capabilitySet` / `requireCapability` helpers
 * were extracted to `@ever-zero/git-core` and are RE-EXPORTED here. `assertCapable` is GitHub's name for
 * the guard; it delegates to git-core's `requireCapability` (identical behavior — same
 * `UnsupportedCapability` throw) so the exported name stays stable. The host-specific
 * `GITHUB_CAPABILITIES` constant stays local by design. No further action.
 */

import type { Capability, CapabilitySet } from './contract.js';
import { capabilitySet, requireCapability } from '@ever-zero/git-core';

// The shared, host-agnostic set builder is canonical in @ever-zero/git-core; re-export it so
// `import { capabilitySet } from '@ever-zero/git-github'` stays stable.
export { capabilitySet } from '@ever-zero/git-core';

/** The full set GitHub advertises (FR-006, AC-4, T017). */
export const GITHUB_CAPABILITIES: CapabilitySet = capabilitySet(
  'pr',
  'webhooks',
  'checks',
  'releases',
  'repo:create',
);

/**
 * Enforce that `host` advertises `capability` before performing a control-plane op.
 * Throws `UnsupportedCapability` otherwise (FR-005). Returns void on success.
 *
 * GitHub's named alias for the shared `requireCapability` guard — kept so the exported name is
 * stable; the behavior (and the error thrown) is identical to `@ever-zero/git-core`'s.
 */
export function assertCapable(
  capabilities: CapabilitySet,
  capability: Capability,
  host: string,
): void {
  requireCapability(capabilities, capability, host);
}
