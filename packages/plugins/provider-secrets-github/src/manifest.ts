/**
 * @ever-zero/provider-secrets-github — the static manifest twin of package.json's `ever` block
 * (051-secrets-providers, FR-016; contracts/secrets-backends.ts `GitHubSecretsBackend`).
 *
 * The WRITE-ONLY reference backend descriptor: selection id `github`
 * (`secrets.provider: github`), binds `'ever.secrets'`, `canGet: false` (values seal one-way and
 * cannot be read back — FR-003, NFR-001, invariant I3), repo|org|environment scope,
 * `GITHUB_TOKEN` by name (the FR-011 env-only bootstrap). OPT-IN, never default.
 */

/** The capability matrix (contracts `SecretsBackendCapabilities` — the write-only case). */
export interface GitHubSecretsCapabilities {
  readonly canGet: false;
  readonly canList: true;
  readonly canSet: true;
  readonly canDelete: true;
  readonly scopes: readonly ['repo', 'org', 'environment'];
}

/** The backend descriptor (contracts `GitHubSecretsBackend`). */
export const GITHUB_SECRETS_BACKEND = {
  selectionId: 'github',
  providesToken: 'ever.secrets',
  accessTokenName: 'GITHUB_TOKEN',
  capabilities: {
    canGet: false,
    canList: true,
    canSet: true,
    canDelete: true,
    scopes: ['repo', 'org', 'environment'],
  } satisfies GitHubSecretsCapabilities,
} as const;

/** The plugin's manifest mirror (package.json `ever` block; read pre-import by the kernel, §73.2). */
export const GITHUB_SECRETS_MANIFEST = {
  name: '@ever-zero/provider-secrets-github',
  provides: ['ever.secrets'],
  needs: {
    secrets: ['GITHUB_TOKEN'],
    net: ['api.github.com'],
  },
} as const;
