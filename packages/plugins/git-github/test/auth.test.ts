/**
 * auth-by-reference (FR-020, NFR-004, AC-11, Edge Case).
 *
 * Secrets are resolved by NAME through a `SecretResolver` and lazily — a value is read only when
 * `token()` / `https()` / `webhookSecret()` is called. A missing/empty reference throws
 * `MissingSecret` with NO unauthenticated fallback.
 */
import { describe, expect, it, vi } from 'vitest';

import { resolveGitHubAuth } from '../src/auth.js';
import type { SecretResolver } from '../src/auth.js';
import { MissingSecret } from '../src/errors.js';

function fakeSecrets(map: Record<string, string | undefined>): SecretResolver {
  return { get: (name: string) => map[name] };
}

describe('resolveGitHubAuth (FR-020, AC-11)', () => {
  it('resolves the token by reference through the secrets resolver', () => {
    const secrets = fakeSecrets({ GITHUB_TOKEN: 'ghp_secret' });
    const auth = resolveGitHubAuth({ tokenEnv: 'GITHUB_TOKEN' }, secrets);
    expect(auth.token()).toBe('ghp_secret');
  });

  it('is LAZY: the secret is not read until token() is called', () => {
    const get = vi.fn((name: string) => (name === 'GITHUB_TOKEN' ? 'ghp_secret' : undefined));
    const auth = resolveGitHubAuth({ tokenEnv: 'GITHUB_TOKEN' }, { get });
    expect(get).not.toHaveBeenCalled(); // resolution deferred to first use
    expect(auth.token()).toBe('ghp_secret');
    expect(get).toHaveBeenCalledWith('GITHUB_TOKEN');
  });

  it('https() uses the token as the password and a conventional default username', () => {
    const auth = resolveGitHubAuth({ tokenEnv: 'GITHUB_TOKEN' }, fakeSecrets({ GITHUB_TOKEN: 't' }));
    expect(auth.https()).toEqual({ username: 'x-access-token', password: 't' });
  });

  it('https() honours an explicit httpsUsername', () => {
    const auth = resolveGitHubAuth(
      { tokenEnv: 'GITHUB_TOKEN', httpsUsername: 'ever-bot' },
      fakeSecrets({ GITHUB_TOKEN: 't' }),
    );
    expect(auth.https().username).toBe('ever-bot');
  });

  it('resolves the webhook secret by its own reference', () => {
    const auth = resolveGitHubAuth(
      { tokenEnv: 'GITHUB_TOKEN', webhookSecretEnv: 'WH' },
      fakeSecrets({ GITHUB_TOKEN: 't', WH: 'whsec' }),
    );
    expect(auth.webhookSecret()).toBe('whsec');
  });

  it('throws MissingSecret with NO fallback when the token is unset (Edge Case)', () => {
    const auth = resolveGitHubAuth({ tokenEnv: 'GITHUB_TOKEN' }, fakeSecrets({}));
    expect(() => auth.token()).toThrow(MissingSecret);
    expect(() => auth.token()).toThrow(/GITHUB_TOKEN/);
  });

  it('treats an EMPTY string as missing (never falls back to an inline credential)', () => {
    const auth = resolveGitHubAuth({ tokenEnv: 'GITHUB_TOKEN' }, fakeSecrets({ GITHUB_TOKEN: '' }));
    expect(() => auth.token()).toThrow(MissingSecret);
  });

  it('throws MissingSecret when webhookSecretEnv is not configured', () => {
    const auth = resolveGitHubAuth({ tokenEnv: 'GITHUB_TOKEN' }, fakeSecrets({ GITHUB_TOKEN: 't' }));
    expect(() => auth.webhookSecret()).toThrow(MissingSecret);
  });

  it('throws a TypeError up-front when tokenEnv is blank (a NAME is required, never inline)', () => {
    expect(() => resolveGitHubAuth({ tokenEnv: '' }, fakeSecrets({}))).toThrow(TypeError);
    // @ts-expect-error — exercising the runtime guard against a non-string ref
    expect(() => resolveGitHubAuth({ tokenEnv: undefined }, fakeSecrets({}))).toThrow(/non-empty/);
  });
});
