/**
 * @ever-zero/git-core — the SHARED capability-gate helpers (FR-003/FR-005).
 *
 * A control-plane op MUST refuse cleanly when its capability is absent — never silently no-op or
 * partially perform. The gate is defense-in-depth: a caller checks membership before invoking AND
 * the provider enforces it again. These three helpers are byte-identical across every git-* adapter,
 * so they are the canonical implementation here; each adapter re-exports the subset it advertises
 * (and keeps host-specific pieces like `GITHUB_CAPABILITIES`, `EMPTY_CAPABILITIES`, or GitHub's
 * `assertCapable` alias local).
 *
 * Closed vs open capability vocabulary (research.md D3): the MVP treats the set as
 * closed-with-extensibility — an unknown token may be advertised but core callers ignore it;
 * `requireCapability` works for any token, known or not.
 */

import type { Capability, CapabilitySet } from './contract.js';
import { UnsupportedCapability } from './errors.js';

/**
 * Build an immutable {@link CapabilitySet} from a list of advertised flags. Accepts a readonly
 * list, so both `capabilitySet('pr', 'webhooks')` and `capabilitySet(...arr)` call sites compile.
 */
export function capabilitySet(...caps: readonly Capability[]): CapabilitySet {
  return new Set<Capability>(caps);
}

/** True iff `set` advertises `cap`. Callers SHOULD test this before a control-plane op (FR-005). */
export function hasCapability(set: CapabilitySet, cap: Capability): boolean {
  return set.has(cap);
}

/**
 * Throw {@link UnsupportedCapability}(cap, host) unless `set` advertises `cap`. The provider calls
 * this at the top of every control-plane method so an unsupported op refuses totally (FR-005,
 * Edge Case). Returns normally (void) when the capability is present.
 */
export function requireCapability(set: CapabilitySet, cap: Capability, host: string): void {
  if (!set.has(cap)) {
    throw new UnsupportedCapability(cap, host);
  }
}
