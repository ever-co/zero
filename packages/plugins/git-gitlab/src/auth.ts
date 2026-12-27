/**
 * Auth-by-reference (FR-020, NFR-004, data-model "GitAuth").
 *
 * A `GitAuth` resolves secrets by NAME through an injected secrets provider, lazily. `token()`
 * throws `MissingSecret` when unresolved — there is no anonymous fallback and no value is ever
 * read from `ever.yml`. GitLab uses the token as the password for isomorphic-git HTTPS basic
 * auth (username is conventionally `oauth2` for personal/project access tokens).
 *
 * TODO(M3): DONE — the shared `GitAuth` SHAPE now lives in `@ever-zero/git-core` (and is re-exported via
 * ./contract.js). The RESOLUTION below stays host-local BY DESIGN: `GitLabAuthRef` /
 * `createGitLabAuth` / `envSecrets` use GitLab's `oauth2` HTTPS convention, distinct from
 * git-github's `x-access-token` flow — a single shared resolver would change behavior, so it is
 * intentionally not unified (a deliberate non-goal, not a gap).
 */

import type { GitAuth } from './contract.js';
import { MissingSecret } from './errors.js';

/** Minimal secrets-provider surface the kernel injects; values resolved by name, never inline. */
export interface SecretsProvider {
  /** Return the secret value for `name`, or `undefined`/empty if unresolved. */
  get(name: string): string | undefined;
}

/** The by-reference credential config (the `tokenEnv:` style refs from ever.yml — names only). */
export interface GitLabAuthRef {
  /** Name of the secret holding the GitLab access token (e.g. 'GITLAB_TOKEN'). */
  readonly tokenEnv: string;
  /** Name of the secret holding the webhook signing token (the `x-gitlab-token` value). */
  readonly webhookSecretEnv?: string;
  /** HTTPS basic-auth username for the data-plane. Default: 'oauth2' (GitLab PAT/project token). */
  readonly username?: string;
}

/**
 * A `process.env`-backed secrets provider. Used as a default when the kernel does not inject one.
 * Reads ONLY the environment — never `ever.yml`. Guarded so it compiles without `@types/node`
 * being load-bearing for the resolution path.
 */
export const envSecrets: SecretsProvider = {
  get(name: string): string | undefined {
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
      ?.env;
    return env?.[name];
  },
};

/**
 * Construct a resolved `GitAuth` handle from a by-reference config and a secrets provider.
 * Resolution is lazy: nothing is read until a method is called, so importing a plugin module
 * has no side effects (FR-012/FR-020).
 */
export function createGitLabAuth(
  ref: GitLabAuthRef,
  secrets: SecretsProvider = envSecrets,
): GitAuth {
  const username = ref.username ?? 'oauth2';

  const resolve = (name: string): string => {
    const value = secrets.get(name);
    if (value === undefined || value === '') {
      throw new MissingSecret(name);
    }
    return value;
  };

  return {
    token(): string {
      return resolve(ref.tokenEnv);
    },
    webhookSecret(): string {
      if (!ref.webhookSecretEnv) {
        throw new MissingSecret('<webhookSecretEnv unset>');
      }
      return resolve(ref.webhookSecretEnv);
    },
    https(): { username: string; password: string } {
      return { username, password: resolve(ref.tokenEnv) };
    },
  };
}
