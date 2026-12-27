/**
 * Resolve-once-at-boot of the SECRETS BACKEND seam (051-secrets-providers, FR-001/FR-002/FR-005/
 * FR-018, NFR-007).
 *
 * Runs at the kernel `resolve` phase, AFTER providers resolve (the generic first/bail pass has
 * already bound the `secrets:`-layer winner into the registry — or thrown PROVIDER_UNRESOLVED for
 * a selected-but-missing backend, the FR-018 typed selection error). Decides the SINGLE active
 * `SecretsProviderRef` (`'ever.secrets'`) provider for this environment with the strict fallback
 * chain (mirrors ./resolve-runtime.ts):
 *
 *   1. the plugin bound to `SecretsProviderRef` in the registry  (a `secrets.provider:` selection,
 *      or the sole installed backend — one winner per ref, FR-005), else
 *   2. `KernelOptions.secretsProvider`                            (today's host-injected option), else
 *   3. `new EnvSecretsProvider()`                                 (today's `process.env` default).
 *
 * With no plugin bound and no option passed the behavior is BYTE-FOR-BYTE today's default (FR-001).
 * The winner is resolved ONCE here; the request path / value resolution stays lazy BY NAME and
 * never re-resolves (NFR-007, Principle 4/9). The backend's OWN bootstrap token (`DOPPLER_TOKEN`,
 * `GITHUB_TOKEN`, `EVER_SECRETS_KEY`) resolves through the BOOT provider (env) only — the plugin
 * contexts are built before this resolve, so no backend can chain into itself (FR-011).
 *
 * @ever-zero/kernel · packages/kernel/src/lifecycle/resolve-secrets.ts
 */

import { SecretsProviderRef } from '@ever-zero/plugin';
import type { ProviderRef } from '../registry/token.js';
import type { Registry } from '../registry/registry.js';
import type { Selection } from '../config/select.js';
import { EnvSecretsProvider, type SecretsProvider } from '../grants/secrets.js';
import { providerUnresolved } from '../errors.js';

/** The `ever.yml` selection LAYER key for the secrets backend (`secrets.provider: <id>`). */
export const SECRETS_SELECTION_LAYER = 'secrets';

/** The stable token id of the secrets seam (mirrors `SecretsProviderRef.id`). */
export const SECRETS_PROVIDER_TOKEN_ID = 'ever.secrets';

/** Where the active secrets backend came from (diagnostics + the CLI's honest reporting). */
export type SecretsProviderSource = 'plugin' | 'options' | 'env-default';

/** The boot-resolved secrets seam: the ONE active provider + its provenance (051 FR-002). */
export interface SecretsResolution {
  /** The single active backend every by-name resolution routes through post-boot. */
  readonly provider: SecretsProvider;
  /** Which rung of the chain won: a plugin, the host option, or the env default. */
  readonly source: SecretsProviderSource;
  /** The `secrets.provider:` selection value, when one was declared in ever.yml. */
  readonly selected?: string;
}

/** Inputs the kernel hands {@link resolveSecrets} once at boot. */
export interface ResolveSecretsInit {
  /** The registry the resolve phase already populated (the selected winner is bound in it). */
  readonly registry: Registry;
  /** The normalized ever.yml selection surface (reads the `secrets:` layer only here). */
  readonly selection: Selection;
  /** The host-injected constructor option (`KernelOptions.secretsProvider`), if any. */
  readonly optionsProvider?: SecretsProvider;
}

/**
 * Resolve the single active secrets backend ONCE (051 FR-002): registry winner > host option >
 * `EnvSecretsProvider`. A `secrets.provider:` selection that no bound plugin answers produces the
 * clear, typed PROVIDER_UNRESOLVED selection error naming the missing selection (FR-018 — hard
 * fail, never a silent env fallback; the generic provider pass normally throws this first, so this
 * check is the defensive twin for direct callers).
 */
export function resolveSecrets(init: ResolveSecretsInit): SecretsResolution {
  const selected = init.selection.selectedFor(SECRETS_SELECTION_LAYER);
  // The plugin token brand and the kernel registry brand are structurally the same `{ id }`
  // carrier (the same bridge kernel.ts uses for MaterializationProviderRef).
  const ref = SecretsProviderRef as unknown as ProviderRef<SecretsProvider>;
  const winner = init.registry.tryResolve<SecretsProvider>(ref);
  if (winner !== undefined) {
    return {
      provider: winner,
      source: 'plugin',
      ...(selected !== undefined ? { selected } : {}),
    };
  }
  if (selected !== undefined) {
    // Selected but unbound — fail loud with the typed selection error (FR-018); NEVER silently
    // fall back to env when the operator explicitly picked a backend.
    throw providerUnresolved(SECRETS_PROVIDER_TOKEN_ID, selected);
  }
  if (init.optionsProvider !== undefined) {
    return { provider: init.optionsProvider, source: 'options' };
  }
  return { provider: new EnvSecretsProvider(), source: 'env-default' }; // FR-001 — unchanged default
}
