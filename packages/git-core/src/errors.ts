/**
 * @ever-zero/git-core — the SHARED error taxonomy.
 *
 * Only the errors that are byte-identical across every git-* adapter live here. Today that is
 * exactly {@link UnsupportedCapability}: the capability gate (FR-005) throws the SAME class, with
 * the SAME message, on GitHub, GitLab, and the generic floor — so it is the canonical home and the
 * shared {@link requireCapability} guard can throw it without importing a host package.
 *
 * Host-SPECIFIC errors deliberately STAY in their adapter because their message text differs per
 * host (and so does the class name in some cases): `MissingSecret`, `FactsOnlyViolation`, and the
 * push-rejection error (`PushRejected` on git-generic, `PushConflict` on git-github) are each
 * defined locally. Each adapter re-exports `UnsupportedCapability` from here so the name a consumer
 * imports from `@ever-zero/git-*` stays stable.
 */

import type { Capability } from './contract.js';

/**
 * Thrown when a control-plane op is requested on a host that does not advertise it (FR-005).
 * The refusal MUST be total — never a silent no-op or a partial perform. `git-generic`
 * (capabilities = ∅) throws this for EVERY control-plane method (AC-5, quickstart §5).
 */
export class UnsupportedCapability extends Error {
  override readonly name = 'UnsupportedCapability';
  constructor(
    readonly capability: Capability,
    readonly host: string,
  ) {
    super(`'${capability}' is unsupported by this host (${host})`);
  }
}
