/**
 * @ever-zero/git-generic — the capability gate (FR-005).
 *
 * A control-plane op MUST refuse cleanly when its capability is absent — never silently no-op or
 * partially perform. The gate is defense-in-depth: a caller checks membership before invoking AND
 * the provider enforces it again here. For the generic floor `EMPTY_CAPABILITIES` means EVERY
 * control-plane op refuses (AC-5).
 *
 * TODO(M3): realized — the byte-identical helpers `hasCapability` / `requireCapability` now live in
 * `@ever-zero/git-core` and are RE-EXPORTED here, so the names a consumer imports are unchanged. The
 * host-specific `EMPTY_CAPABILITIES` constant (the floor advertises nothing) stays local.
 *
 * Closed vs open capability vocabulary (research.md D3): the MVP treats the set as
 * closed-with-extensibility — an unknown token may be advertised but core callers ignore it.
 */

import type { Capability, CapabilitySet } from './contract.js';

// The shared, host-agnostic gate helpers are canonical in @ever-zero/git-core; re-export them so
// `import { hasCapability, requireCapability } from '@ever-zero/git-generic'` stays stable.
export { hasCapability, requireCapability } from '@ever-zero/git-core';

/** The empty capability set — the generic SSH floor advertises NO control-plane ability (FR-006). */
export const EMPTY_CAPABILITIES: CapabilitySet = new Set<Capability>();
