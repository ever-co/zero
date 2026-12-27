/**
 * @ever-zero/provider-secrets-github — GitHub Actions Secrets behind `SecretsProviderRef`
 * (051-secrets-providers, FR-003/FR-011/FR-016, NFR-001; contracts/secrets-backends.ts
 * `GitHubSecretsProvider`; the git-github named-integration precedent).
 *
 * The load-bearing WRITE-ONLY example of the widened seam: GitHub seals every secret one-way, so
 * values CANNOT be read back — the provider structurally OMITS `get` (the honest expression over
 * the optional-`get` interface; callers surface the distinct `write-only` state, never a
 * fabricated value and never a `not-provisioned` masquerade). `set` = public-key GET →
 * libsodium-sealed PUT (the sealer is an injectable port; see ./seal.ts); `list`/`delete`/`has`
 * work; scope maps repo|org|environment (invariant I5).
 *
 * Bootstrap (FR-011, invariant I6): `GITHUB_TOKEN` is resolved BY NAME from env ONLY — never
 * through the backend being bootstrapped. Creds-absent ⇒ every operation fails with the TYPED
 * not-provisioned error naming the token (an actionable configuration gap, never a silent no-op).
 */

import { SecretsProviderRef, definePlugin } from '@ever-zero/plugin';
import type { SecretsMeta } from '@ever-zero/plugin';

import { createGitHubSecretsRest, GitHubSecretsApiError } from './rest.js';
import type { FetchLike, GitHubSecretsRest, GitHubSecretsScope } from './rest.js';
import { libsodiumSeal } from './seal.js';
import type { SealFn } from './seal.js';
import { GITHUB_SECRETS_BACKEND, GITHUB_SECRETS_MANIFEST } from './manifest.js';

export { createGitHubSecretsRest, GitHubSecretsApiError, basePathFor, scopeKindOf } from './rest.js';
export type { FetchLike, GitHubSecretsRest, GitHubSecretsRestOptions, GitHubSecretsScope } from './rest.js';
export { libsodiumSeal, SealDependencyMissingError } from './seal.js';
export type { SealFn } from './seal.js';
export { GITHUB_SECRETS_BACKEND, GITHUB_SECRETS_MANIFEST } from './manifest.js';
export type { GitHubSecretsCapabilities } from './manifest.js';

/** Typed "the backend's own access token is absent" signal (FR-011 — a config gap, not a bug). */
export class GitHubSecretsNotProvisionedError extends Error {
  readonly reason = 'not-provisioned' as const;
  constructor(detail?: string) {
    super(
      detail ??
        `the GitHub secrets backend is not provisioned — set ${GITHUB_SECRETS_BACKEND.accessTokenName} ` +
          '(a repo-scoped token with the `secrets` permission) in the environment (by name, FR-011)',
    );
    this.name = 'GitHubSecretsNotProvisionedError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Options for {@link createGitHubSecretsProvider}. */
export interface GitHubSecretsProviderOptions {
  /** The default `owner/repo` (or org login for org-kind scopes) calls address. */
  readonly repository?: string;
  /** The env map `GITHUB_TOKEN`/`GITHUB_REPOSITORY` are read from BY NAME (default `process.env`). */
  readonly env?: Record<string, string | undefined>;
  /** The injectable HTTP transport (tests drive a fake; default the global `fetch`). */
  readonly fetch?: FetchLike;
  /** The injectable sealer (tests inject a deterministic fake; default {@link libsodiumSeal}). */
  readonly seal?: SealFn;
  /** The API origin override (GHES/tests). */
  readonly apiUrl?: string;
}

/**
 * The write-only provider shape (contracts `GitHubSecretsProvider`): NOTE `get` is intentionally
 * ABSENT — the structural expression of a write-only backend (FR-003). `has` derives from `list`.
 */
export interface GitHubSecretsProvider {
  has(name: string, scope?: GitHubSecretsScope): Promise<boolean>;
  list(scope?: GitHubSecretsScope): Promise<readonly SecretsMeta[]>;
  set(name: string, value: string, scope?: GitHubSecretsScope): Promise<void>;
  delete(name: string, scope?: GitHubSecretsScope): Promise<void>;
}

/**
 * Build the write-only GitHub backend. LAZY provisioning: the token is read (BY NAME, env-only —
 * FR-011) when the FIRST operation runs, so constructing the provider creds-free never throws;
 * the typed not-provisioned error surfaces on use, exactly when it is actionable.
 */
export function createGitHubSecretsProvider(
  opts: GitHubSecretsProviderOptions = {},
): GitHubSecretsProvider {
  const env = opts.env ?? process.env;
  const seal = opts.seal ?? libsodiumSeal;
  let cached: GitHubSecretsRest | undefined;

  function rest(): GitHubSecretsRest {
    if (cached !== undefined) return cached;
    const token = env[GITHUB_SECRETS_BACKEND.accessTokenName];
    if (typeof token !== 'string' || token.trim().length === 0) {
      throw new GitHubSecretsNotProvisionedError();
    }
    const repository = opts.repository ?? env['GITHUB_REPOSITORY'] ?? '';
    cached = createGitHubSecretsRest({
      token: token.trim(),
      repository,
      ...(opts.apiUrl !== undefined ? { apiUrl: opts.apiUrl } : {}),
      ...(opts.fetch !== undefined ? { fetch: opts.fetch } : {}),
    });
    return cached;
  }

  return {
    // `get` is intentionally NOT implemented — write-only backend (FR-003, invariant I3).
    async has(name, scope) {
      const metas = await rest().listSecrets(scope);
      return metas.some((m) => m.name === name);
    },
    async list(scope) {
      return rest().listSecrets(scope); // names + metadata ONLY — GitHub never returns a value (I7)
    },
    async set(name, value, scope) {
      const r = rest();
      const { keyId, key } = await r.publicKey(scope);
      const sealed = await seal(value, key); // the value is transient — sealed before it leaves
      await r.putSecret(name, sealed, keyId, scope);
    },
    async delete(name, scope) {
      await rest().deleteSecret(name, scope);
    },
  };
}

/** The plugin instance: provides the write-only backend behind `SecretsProviderRef` (I1). */
const githubSecretsPlugin = definePlugin({
  name: GITHUB_SECRETS_MANIFEST.name,
  provides: [
    {
      ref: SecretsProviderRef,
      impl: () => createGitHubSecretsProvider(),
    },
  ],
});

export default githubSecretsPlugin;
export { githubSecretsPlugin };
