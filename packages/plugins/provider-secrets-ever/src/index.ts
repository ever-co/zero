/**
 * @ever-zero/provider-secrets-ever — "Ever Zero Secrets", the DEFAULT-ELIGIBLE OSS secrets backend
 * (051-secrets-providers, FR-010/FR-021, NFR-002/NFR-006; contracts/secrets-backends.ts
 * `EverSecretsBackend`; Constitution Principle 8/9 + the OSS-only-defaults rule).
 *
 * Binds `SecretsProviderRef` (`'ever.secrets'`) to a full-CRUD sealed LOCAL store
 * (`.ever/secrets.local.sealed`, aes-256-gcm via `node:crypto` — no network, no vendor SDK).
 * CREDS-FREE by construction (FR-021, NFR-006): when `EVER_SECRETS_KEY` is absent the store
 * GENERATES a sealing key on first use and persists it to the gitignored `.ever/secrets.key`, so
 * `set`/`list`/`get` work with ZERO env — the only `list`-capable default, which is what makes the
 * creds-free "Ever Zero Secrets" dashboard page render REAL masked data instead of the empty state.
 *
 * Selected via `ever.yml` `secrets.provider: ever` (the package-name discriminator), or bound as
 * the sole installed backend. The plugin is a `definePlugin` identity object — zero work at import.
 */

import { SecretsProviderRef, definePlugin } from '@ever-zero/plugin';

import { createEverSecretsStore } from './store.js';
import { EVER_SECRETS_MANIFEST } from './manifest.js';

// The sealed store (the provider implementation + its seams).
export {
  createEverSecretsStore,
  resolveSealingKey,
  ensureGitignore,
  keysEqual,
  EVER_SECRETS_DIR,
  SEALED_STORE_FILE,
  SEALING_KEY_FILE,
  SEALING_KEY_ENV,
} from './store.js';
export type { EverSecretsStore, EverSecretsStoreOptions } from './store.js';

// The static backend descriptor + manifest mirror (pre-install reasoning).
export { EVER_SECRETS_BACKEND, EVER_SECRETS_MANIFEST } from './manifest.js';
export type { EverSecretsCapabilities } from './manifest.js';

/**
 * The plugin instance: provides the sealed store behind `SecretsProviderRef` (invariant I1 —
 * exactly `['ever.secrets']`). The store roots at the invoking project (`process.cwd()`), matching
 * the CLI's one-shot-verb working-directory convention (the same root `.ever/domains.json` uses).
 * Lazy: constructing the provider touches no file; the sealing key is resolved (and, creds-free,
 * generated + persisted) on the FIRST operation that needs it (FR-021).
 */
const everSecretsPlugin = definePlugin({
  name: EVER_SECRETS_MANIFEST.name,
  provides: [
    {
      ref: SecretsProviderRef,
      impl: () => createEverSecretsStore({ root: process.cwd() }),
    },
  ],
});

export default everSecretsPlugin;
export { everSecretsPlugin };
