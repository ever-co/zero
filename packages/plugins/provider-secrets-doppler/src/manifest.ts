/**
 * @ever-zero/provider-secrets-doppler — the static manifest twin of package.json's `ever` block
 * (051-secrets-providers, FR-017; contracts/secrets-backends.ts `DopplerSecretsBackend`).
 *
 * The FULL-CRUD reference backend descriptor: selection id `doppler`
 * (`secrets.provider: doppler`), binds `'ever.secrets'`, all of get/list/set/delete (Doppler CAN
 * read values back — invariant I4), project+config scope, `DOPPLER_TOKEN` by name (the FR-011
 * env-only bootstrap). OPT-IN, never default.
 */

/** The capability matrix (contracts `SecretsBackendCapabilities` — the full-CRUD case). */
export interface DopplerSecretsCapabilities {
  readonly canGet: true;
  readonly canList: true;
  readonly canSet: true;
  readonly canDelete: true;
  readonly scopes: readonly ['project', 'environment'];
}

/** The backend descriptor (contracts `DopplerSecretsBackend`). */
export const DOPPLER_SECRETS_BACKEND = {
  selectionId: 'doppler',
  providesToken: 'ever.secrets',
  accessTokenName: 'DOPPLER_TOKEN',
  capabilities: {
    canGet: true,
    canList: true,
    canSet: true,
    canDelete: true,
    scopes: ['project', 'environment'],
  } satisfies DopplerSecretsCapabilities,
} as const;

/** The plugin's manifest mirror (package.json `ever` block; read pre-import by the kernel, §73.2). */
export const DOPPLER_SECRETS_MANIFEST = {
  name: '@ever-zero/provider-secrets-doppler',
  provides: ['ever.secrets'],
  needs: {
    secrets: ['DOPPLER_TOKEN'],
    net: ['api.doppler.com'],
  },
} as const;
