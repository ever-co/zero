/**
 * @ever-zero/provider-secrets-doppler — Doppler behind `SecretsProviderRef` (051-secrets-providers,
 * FR-004/FR-011/FR-017; contracts/secrets-backends.ts `DopplerSecretsProvider`; the
 * named-integration precedent).
 *
 * The FULL-CRUD reference backend (invariant I4): Doppler CAN read values back, so the provider
 * implements every widened member — `get`/`has`/`list`/`set`/`delete` — over the REST `/v3`
 * surface (./rest.ts, injectable fetch port). Scope maps `SecretScope.project` → Doppler
 * `project` and `SecretScope.environment` → Doppler `config` (invariant I5). `list` folds the
 * fetched map into value-free `SecretMeta[]` (names only — invariant I7); a value is returned
 * ONLY by an explicit `get`.
 *
 * Bootstrap (FR-011, invariant I6): `DOPPLER_TOKEN` is resolved BY NAME from env ONLY — never
 * through the backend being bootstrapped. Creds-absent ⇒ every operation fails with the TYPED
 * not-provisioned error naming the token (an actionable configuration gap, never a silent no-op).
 */

import { SecretsProviderRef, definePlugin } from '@ever-zero/plugin';
import type { SecretsMeta, SecretsScope } from '@ever-zero/plugin';

import { createDopplerSecretsRest, metasFromSecretsMap } from './rest.js';
import type { DopplerSecretsRest, FetchLike } from './rest.js';
import { DOPPLER_SECRETS_BACKEND, DOPPLER_SECRETS_MANIFEST } from './manifest.js';

export {
  createDopplerSecretsRest,
  DopplerSecretsApiError,
  dopplerScopeOf,
  metasFromSecretsMap,
} from './rest.js';
export type { DopplerSecretsRest, DopplerSecretsRestOptions, FetchLike } from './rest.js';
export { DOPPLER_SECRETS_BACKEND, DOPPLER_SECRETS_MANIFEST } from './manifest.js';
export type { DopplerSecretsCapabilities } from './manifest.js';

/** Typed "the backend's own access token is absent" signal (FR-011 — a config gap, not a bug). */
export class DopplerSecretsNotProvisionedError extends Error {
  readonly reason = 'not-provisioned' as const;
  constructor(detail?: string) {
    super(
      detail ??
        `the Doppler secrets backend is not provisioned — set ${DOPPLER_SECRETS_BACKEND.accessTokenName} ` +
          '(a config-scoped service token) in the environment (by name, FR-011)',
    );
    this.name = 'DopplerSecretsNotProvisionedError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Options for {@link createDopplerSecretsProvider}. */
export interface DopplerSecretsProviderOptions {
  /** The default Doppler project a scope-less call addresses. */
  readonly project?: string;
  /** The default Doppler config (environment) a scope-less call addresses. */
  readonly config?: string;
  /** The env map `DOPPLER_TOKEN`/`DOPPLER_PROJECT`/`DOPPLER_CONFIG` are read from BY NAME. */
  readonly env?: Record<string, string | undefined>;
  /** The injectable HTTP transport (tests drive a fake; default the global `fetch`). */
  readonly fetch?: FetchLike;
  /** The API origin override (tests). */
  readonly apiUrl?: string;
}

/** The full-CRUD provider shape (contracts `DopplerSecretsProvider`). */
export interface DopplerSecretsProvider {
  get(name: string, scope?: SecretsScope): Promise<string | undefined>;
  has(name: string, scope?: SecretsScope): Promise<boolean>;
  list(scope?: SecretsScope): Promise<readonly SecretsMeta[]>;
  set(name: string, value: string, scope?: SecretsScope): Promise<void>;
  delete(name: string, scope?: SecretsScope): Promise<void>;
}

/**
 * Build the full-CRUD Doppler backend. LAZY provisioning: the token is read (BY NAME, env-only —
 * FR-011) when the FIRST operation runs, so constructing the provider creds-free never throws;
 * the typed not-provisioned error surfaces on use, exactly when it is actionable.
 */
export function createDopplerSecretsProvider(
  opts: DopplerSecretsProviderOptions = {},
): DopplerSecretsProvider {
  const env = opts.env ?? process.env;
  let cached: DopplerSecretsRest | undefined;

  function rest(): DopplerSecretsRest {
    if (cached !== undefined) return cached;
    const token = env[DOPPLER_SECRETS_BACKEND.accessTokenName];
    if (typeof token !== 'string' || token.trim().length === 0) {
      throw new DopplerSecretsNotProvisionedError();
    }
    cached = createDopplerSecretsRest({
      token: token.trim(),
      project: opts.project ?? env['DOPPLER_PROJECT'] ?? '',
      config: opts.config ?? env['DOPPLER_CONFIG'] ?? '',
      ...(opts.apiUrl !== undefined ? { apiUrl: opts.apiUrl } : {}),
      ...(opts.fetch !== undefined ? { fetch: opts.fetch } : {}),
    });
    return cached;
  }

  return {
    async get(name, scope) {
      const map = await rest().fetchSecrets(scope);
      const raw = map[name]?.raw;
      return typeof raw === 'string' ? raw : undefined;
    },
    async has(name, scope) {
      return (await rest().fetchSecrets(scope))[name] !== undefined;
    },
    async list(scope) {
      // Names + metadata ONLY — the fetched values are dropped at this boundary (invariant I7).
      return metasFromSecretsMap(await rest().fetchSecrets(scope), scope);
    },
    async set(name, value, scope) {
      await rest().postSecrets({ [name]: value }, scope);
    },
    async delete(name, scope) {
      // The documented delete shape: the same POST with the value set to `null`.
      await rest().postSecrets({ [name]: null }, scope);
    },
  };
}

/** The plugin instance: provides the full-CRUD backend behind `SecretsProviderRef` (I1). */
const dopplerSecretsPlugin = definePlugin({
  name: DOPPLER_SECRETS_MANIFEST.name,
  provides: [
    {
      ref: SecretsProviderRef,
      impl: () => createDopplerSecretsProvider(),
    },
  ],
});

export default dopplerSecretsPlugin;
export { dopplerSecretsPlugin };
