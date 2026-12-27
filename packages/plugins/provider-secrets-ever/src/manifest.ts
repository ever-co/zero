/**
 * @ever-zero/provider-secrets-ever — the static manifest twin of package.json's `ever` block
 * (051-secrets-providers, FR-010/FR-021; contracts/secrets-backends.ts `EverSecretsBackend`).
 *
 * The DEFAULT-ELIGIBLE OSS backend descriptor: selection id `ever` (`secrets.provider: ever`),
 * binds `'ever.secrets'`, full CRUD, project+environment scope. `EVER_SECRETS_KEY` is the
 * OPTIONAL by-name override key — NOT a precondition (the backend auto-generates + persists its
 * own sealing key creds-free, FR-021/NFR-006).
 */

/** The capability matrix a UI/`0 secret` reads pre-invoke (contracts `SecretsBackendCapabilities`). */
export interface EverSecretsCapabilities {
  readonly canGet: true;
  readonly canList: true;
  readonly canSet: true;
  readonly canDelete: true;
  readonly scopes: readonly ['project', 'environment'];
}

/** The backend descriptor (contracts `SecretsBackendDescriptor`, specialized `EverSecretsBackend`). */
export const EVER_SECRETS_BACKEND = {
  /** The `secrets.provider:` selection value (matches the package-name discriminator `ever`). */
  selectionId: 'ever',
  /** The one provider-ref token every secrets backend competes for (invariant I1). */
  providesToken: 'ever.secrets',
  /** The OPTIONAL by-name override key; `set`/`list`/`get` work with it ABSENT (FR-021). */
  accessTokenName: 'EVER_SECRETS_KEY',
  capabilities: {
    canGet: true,
    canList: true,
    canSet: true,
    canDelete: true,
    scopes: ['project', 'environment'],
  } satisfies EverSecretsCapabilities,
} as const;

/** The plugin's manifest mirror (package.json `ever` block; read pre-import by the kernel, §73.2). */
export const EVER_SECRETS_MANIFEST = {
  name: '@ever-zero/provider-secrets-ever',
  provides: ['ever.secrets'],
  needs: {
    secrets: ['EVER_SECRETS_KEY'],
    // The EXACT files the sealed store touches under the project root (least privilege, §33):
    // the sealed store, the auto-generated key, and the idempotent gitignore shield.
    fs: ['.ever/secrets.local.sealed', '.ever/secrets.key', '.ever/.gitignore'],
  },
} as const;
