/**
 * @ever-zero/git-generic — auth by reference (FR-020, NFR-004, data-model "GitAuth").
 *
 * Credentials are resolved by NAME through an injected secrets provider — never an inline literal
 * from ever.yml. A missing/invalid reference fails with an actionable `MissingSecret` and NEVER
 * falls back to an unauthenticated or inline credential. Short-lived scoped tokens are preferred.
 *
 * The generic floor pushes to a remote over HTTPS basic auth (isomorphic-git's `onAuth`) or over
 * SSH; for the universal-floor case the token may legitimately be absent (an anonymous/public
 * remote, or SSH-key auth handled by the transport), in which case `token()` still throws so a
 * caller that *requires* a token gets a clear error rather than a silent empty credential.
 */

import type { GitAuth } from './contract.js';
import { MissingSecret } from './errors.js';

/** A by-reference credential config (the ever.yml surface). Holds NAMES, never values (FR-020). */
export interface GitAuthRef {
  /** e.g. 'GIT_TOKEN' — resolved via the secrets provider. */
  readonly tokenEnv?: string;
  /** e.g. 'GIT_WEBHOOK_SECRET' — resolved via the secrets provider. */
  readonly webhookSecretEnv?: string;
  /** A reference to an SSH private key for the generic SSH floor (resolved by name, not inline). */
  readonly sshKeyRef?: string;
  /** Optional HTTPS username (e.g. 'oauth2', 'x-access-token'); defaults to the token-as-username. */
  readonly httpsUsername?: string;
}

/** Resolves a secret NAME to its value, or `undefined` if unset. Injected by the kernel (FR-020). */
export type SecretResolver = (name: string) => string | undefined;

/**
 * A {@link GitAuth} that resolves each secret lazily through `resolve`. Nothing is read eagerly,
 * so constructing the provider never touches the secrets provider; resolution happens only when a
 * data-plane/webhook op actually needs the credential.
 */
export class ReferenceGitAuth implements GitAuth {
  constructor(
    private readonly ref: GitAuthRef,
    private readonly resolve: SecretResolver,
  ) {}

  /** Resolve the host token by reference; throws `MissingSecret` with no fallback (FR-020). */
  token(): string {
    const name = this.ref.tokenEnv;
    if (!name) {
      throw new MissingSecret('<tokenEnv unset>');
    }
    const value = this.resolve(name);
    if (value === undefined || value === '') {
      throw new MissingSecret(name);
    }
    return value;
  }

  /** Resolve the webhook signing secret by reference; throws `MissingSecret` with no fallback. */
  webhookSecret(): string {
    const name = this.ref.webhookSecretEnv;
    if (!name) {
      throw new MissingSecret('<webhookSecretEnv unset>');
    }
    const value = this.resolve(name);
    if (value === undefined || value === '') {
      throw new MissingSecret(name);
    }
    return value;
  }

  /**
   * HTTPS basic-auth pair for the isomorphic-git data-plane. The token becomes the password; the
   * username defaults to the token itself unless a non-secret `httpsUsername` was configured
   * (GitHub/GitLab convention: any non-empty username + token-as-password).
   */
  https(): { username: string; password: string } {
    const password = this.token();
    return { username: this.ref.httpsUsername ?? password, password };
  }
}
