/**
 * @ever-zero/provider-secrets-doppler — the LIVE credential suite (051-secrets-providers, FR-004/FR-011/
 * FR-017; CLAUDE.md live-cred rule). The default `test/doppler.test.ts` drives a FAKE `/v3`
 * transport — faithful for the fold logic, but it CANNOT prove the real Doppler REST shape (auth
 * header, `/v3/configs/config/secrets` path, the `{ secrets: { NAME: { raw } } }` envelope) still
 * matches the live API. This suite closes that gap: it drives the REAL provider over the GLOBAL
 * `fetch` against the LIVE Doppler API, end-to-end, for real.
 *
 * SKIP-GREEN with no creds (the creds-free default suite is unaffected): every leg is gated with
 * `describe.skipIf(!hasCred('DOPPLER_TOKEN'))` reading `DOPPLER_TOKEN` (+ the non-secret
 * `DOPPLER_PROJECT`/`DOPPLER_CONFIG` scope) from the local `*.env` credentials folder via the shared loader.
 * With the cred present locally/nightly it RUNS LIVE — a real authenticated round-trip. Value-free:
 * the assertions never read or echo a secret VALUE — only the value-free `SecretsMeta[]` names.
 */

import { describe, it, expect } from 'vitest';

import { SecretsProviderRef } from '@ever-zero/plugin';

import dopplerSecretsPlugin, {
  createDopplerSecretsProvider,
  DopplerSecretsNotProvisionedError,
} from '../../src/index.js';
import { hasCred } from './creds.js';

const HAS = hasCred('DOPPLER_TOKEN');

describe.skipIf(!HAS)('LIVE @ever-zero/provider-secrets-doppler — real Doppler /v3 round-trip', () => {
  it('list() authenticates and returns value-free SecretsMeta[] from the live config (FR-017, I7)', async () => {
    // The provider reads DOPPLER_TOKEN / DOPPLER_PROJECT / DOPPLER_CONFIG BY NAME from process.env
    // (the loader lifted them from the local credentials folder). No fake transport — the GLOBAL fetch hits the
    // live REST API. `list` folds the fetched map into names-only metadata (invariant I7).
    const provider = createDopplerSecretsProvider();
    const metas = await provider.list();
    expect(Array.isArray(metas)).toBe(true);
    for (const m of metas) {
      expect(typeof m.name).toBe('string');
      expect(m.name.length).toBeGreaterThan(0);
      // I7: a listed meta is value-free — no `value`/`raw` field ever crosses this boundary.
      expect((m as Record<string, unknown>)['value']).toBeUndefined();
      expect((m as Record<string, unknown>)['raw']).toBeUndefined();
    }
  });

  it('has() answers against the live config without leaking a value (FR-017)', async () => {
    const provider = createDopplerSecretsProvider();
    // A name that (almost certainly) does not exist ⇒ false, proving the live has()/fetch path runs.
    const present = await provider.has('__ever_live_probe_absent__');
    expect(typeof present).toBe('boolean');
    expect(present).toBe(false);
  });

  it('the plugin binds the live provider behind SecretsProviderRef (I1) and it lists live', async () => {
    expect(dopplerSecretsPlugin.provides?.[0]?.ref).toBe(SecretsProviderRef);
    const provider = (dopplerSecretsPlugin.provides![0]!.impl as () => ReturnType<typeof createDopplerSecretsProvider>)();
    const metas = await provider.list();
    expect(Array.isArray(metas)).toBe(true);
  });
});

// A creds-free ASSERTION that runs ALWAYS (so this file is not vacuous when skipped): with no token
// the provider fails LAZILY with the typed not-provisioned error naming DOPPLER_TOKEN — never a
// silent success, never a hang. This is the honest absent-cred contract the live path complements.
describe('@ever-zero/provider-secrets-doppler — absent-cred contract (always runs, creds-free)', () => {
  it('an empty env fails list() with the typed not-provisioned error (FR-011)', async () => {
    const provider = createDopplerSecretsProvider({ env: {} });
    await expect(provider.list()).rejects.toBeInstanceOf(DopplerSecretsNotProvisionedError);
  });
});
