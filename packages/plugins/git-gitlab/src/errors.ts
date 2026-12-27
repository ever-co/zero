/**
 * Error taxonomy for the GitLab provider (mirrors `git-core`'s shared kinds, FR-005/FR-020).
 *
 * `UnsupportedCapability` is byte-identical across every git-* adapter, so it now lives in
 * `@ever-zero/git-core` and is RE-EXPORTED here (the name a consumer imports is unchanged). The
 * host-specific `MissingSecret`, whose message text is particular to GitLab, stays local.
 *
 * TODO(M3): realized — the shared `UnsupportedCapability` is owned by `@ever-zero/git-core`; `MissingSecret`
 * remains here because its message differs per adapter. The exported names/shapes do not change.
 */

// The shared capability-refusal error is canonical in @ever-zero/git-core; re-export it so
// `import { UnsupportedCapability } from '@ever-zero/git-gitlab'` (and ./errors.js) stays stable.
export { UnsupportedCapability } from '@ever-zero/git-core';

/**
 * Thrown when a credential reference cannot be resolved. There is NO unauthenticated fallback
 * and NO inline-from-ever.yml fallback — a missing secret is a hard, actionable failure (FR-020).
 */
export class MissingSecret extends Error {
  override readonly name = 'MissingSecret';
  constructor(readonly secretName: string) {
    super(
      `Missing secret '${secretName}'. Set it in the environment / secrets provider; ` +
        `Ever Zero never reads a credential value from ever.yml and never falls back to anonymous access.`,
    );
  }
}
