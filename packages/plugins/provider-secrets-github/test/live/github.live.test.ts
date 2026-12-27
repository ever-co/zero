/**
 * @ever-zero/provider-secrets-github — the LIVE credential suite (051-secrets-providers, FR-003/FR-011/
 * FR-016; CLAUDE.md live-cred rule). The default `test/github.test.ts` drives a FAKE REST + a fake
 * sealer — faithful for the seal/list logic, but it cannot prove the real GitHub Actions Secrets
 * REST shape (auth header, `/repos/{owner}/{repo}/actions/secrets` path, the `{ secrets: [...] }`
 * envelope) still matches the live API. This suite closes that gap: it drives the REAL provider over
 * the GLOBAL `fetch` against the LIVE GitHub REST API, end-to-end, for real.
 *
 * SKIP-GREEN with no creds (the creds-free default suite is unaffected): every leg is gated with
 * `describe.skipIf(!hasCred('GITHUB_TOKEN', 'GITHUB_REPOSITORY'))` reading a `owner/repo`-scoped
 * token BY NAME from the local `*.env` credentials folder. With the cred present locally/nightly it RUNS LIVE.
 * Value-free: GitHub Actions secrets are WRITE-ONLY (values never returned), and this suite performs
 * only READ operations (`list`/`has`) — it never writes/deletes a secret in the live repo, so it is
 * side-effect-free and safe to run against a real repository.
 */

import { describe, it, expect } from 'vitest';

import { SecretsProviderRef } from '@ever-zero/plugin';

import githubSecretsPlugin, {
  createGitHubSecretsProvider,
  GitHubSecretsNotProvisionedError,
} from '../../src/index.js';
import { hasCred } from './creds.js';

const HAS = hasCred('GITHUB_TOKEN', 'GITHUB_REPOSITORY');

describe.skipIf(!HAS)('LIVE @ever-zero/provider-secrets-github — real GitHub Actions Secrets round-trip', () => {
  it('list() authenticates and returns value-free SecretsMeta[] from the live repo (FR-003, I7)', async () => {
    // The provider reads GITHUB_TOKEN / GITHUB_REPOSITORY BY NAME from process.env (the loader lifted
    // them). No fake REST — the GLOBAL fetch hits the live API. GitHub NEVER returns a value (I7): a
    // listed meta is names + metadata only.
    const provider = createGitHubSecretsProvider();
    const metas = await provider.list();
    expect(Array.isArray(metas)).toBe(true);
    for (const m of metas) {
      expect(typeof m.name).toBe('string');
      expect((m as Record<string, unknown>)['value']).toBeUndefined();
    }
  });

  it('has() answers against the live repo without a value (write-only backend, FR-003)', async () => {
    const provider = createGitHubSecretsProvider();
    const present = await provider.has('__EVER_LIVE_PROBE_ABSENT__');
    expect(typeof present).toBe('boolean');
    expect(present).toBe(false);
  });

  it('the provider structurally OMITS get() — the write-only expression (FR-003, invariant I3)', () => {
    const provider = createGitHubSecretsProvider();
    // A write-only backend must not expose a value-read op — callers surface the distinct write-only
    // state rather than a fabricated value (never a not-provisioned masquerade).
    expect((provider as Record<string, unknown>)['get']).toBeUndefined();
  });

  it('the plugin binds the live provider behind SecretsProviderRef (I1) and it lists live', async () => {
    expect(githubSecretsPlugin.provides?.[0]?.ref).toBe(SecretsProviderRef);
    const provider = (githubSecretsPlugin.provides![0]!.impl as () => ReturnType<typeof createGitHubSecretsProvider>)();
    const metas = await provider.list();
    expect(Array.isArray(metas)).toBe(true);
  });
});

// A creds-free ASSERTION that runs ALWAYS: with no token the provider fails LAZILY with the typed
// not-provisioned error naming GITHUB_TOKEN — never a silent success. This is the honest absent-cred
// contract the live path complements (so the file is not vacuous when the live legs skip).
describe('@ever-zero/provider-secrets-github — absent-cred contract (always runs, creds-free)', () => {
  it('an empty env fails list() with the typed not-provisioned error (FR-011)', async () => {
    const provider = createGitHubSecretsProvider({ env: {} });
    await expect(provider.list()).rejects.toBeInstanceOf(GitHubSecretsNotProvisionedError);
  });
});
