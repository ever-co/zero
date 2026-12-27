/**
 * @ever-zero/git-github — auth BY REFERENCE (FR-020, NFR-004, §33).
 *
 * `ever.yml` carries only NAMES (`tokenEnv: GITHUB_TOKEN`), never values. The kernel resolves
 * those names through a secrets provider at boot and hands the provider a `GitAuth` whose
 * `token()` / `webhookSecret()` resolve lazily. A missing reference throws `MissingSecret` with
 * NO unauthenticated fallback. No value is ever read from `ever.yml`.
 *
 * We depend only on a minimal structural `SecretResolver` (one method) so the type graph stays
 * vendor-free and we don't hard-import `@ever-zero/kernel`; the kernel's `SecretsProvider` satisfies it.
 *
 * TODO(M3): `GitAuth` SHAPE already shared via `@ever-zero/git-core` (re-exported via ./contract.js);
 * resolution LEFT IN PLACE — deferred: GitHub's `x-access-token` HTTPS convention (`GitHubAuthRef` +
 * `resolveGitHubAuth`) differs from git-gitlab's `GitLabAuthRef` / `createGitLabAuth` / `oauth2`
 * flow, so a single shared resolver would change behavior (forbidden by the behavior-neutral rule).
 */

import type { GitAuth } from './contract.js';
import { MissingSecret } from './errors.js';

/** The by-reference handles the GitHub provider reads from `ever.yml` (names only, FR-020). */
export interface GitHubAuthRef {
  /** Secret name for the host token, e.g. 'GITHUB_TOKEN'. */
  readonly tokenEnv: string;
  /** Secret name for the webhook signing secret, e.g. 'GITHUB_WEBHOOK_SECRET'. */
  readonly webhookSecretEnv?: string;
  /**
   * The username for isomorphic-git HTTPS basic auth. GitHub accepts any non-empty username when
   * the password is a token (convention: 'x-access-token' for an installation/app token).
   */
  readonly httpsUsername?: string;
}

/**
 * The minimal secrets surface this adapter needs. The kernel's `SecretsProvider.get(name)` (which
 * returns a handle) is adapted to this by the plugin entry; here we only need a string-or-undefined
 * lookup so the resolution stays simple and fully typed.
 */
export interface SecretResolver {
  /** Resolve a secret value by name. MUST return `undefined` when unset (never throw, never guess). */
  get(name: string): string | undefined;
}

/**
 * Build the resolved {@link GitAuth} handle from a by-reference config and a secrets resolver.
 * Resolution is lazy: a value is read only when `token()` / `webhookSecret()` / `https()` is
 * called, and a missing value throws `MissingSecret` at that point (no fallback).
 */
export function resolveGitHubAuth(ref: GitHubAuthRef, secrets: SecretResolver): GitAuth {
  if (typeof ref.tokenEnv !== 'string' || ref.tokenEnv.trim() === '') {
    throw new TypeError(
      "@ever-zero/git-github: 'tokenEnv' must be a non-empty secret NAME (e.g. 'GITHUB_TOKEN') — " +
        'auth is by reference, never an inline value (FR-020)',
    );
  }
  const require = (name: string): string => {
    const value = secrets.get(name);
    if (value === undefined || value === '') {
      throw new MissingSecret(name);
    }
    return value;
  };

  return {
    token(): string {
      return require(ref.tokenEnv);
    },
    webhookSecret(): string {
      if (ref.webhookSecretEnv === undefined) {
        throw new MissingSecret('GITHUB_WEBHOOK_SECRET (no webhookSecretEnv configured)');
      }
      return require(ref.webhookSecretEnv);
    },
    https(): { username: string; password: string } {
      // GitHub HTTPS basic auth: token as the password (FR-020). Username is conventional only.
      return {
        username: ref.httpsUsername ?? 'x-access-token',
        password: require(ref.tokenEnv),
      };
    },
  };
}
