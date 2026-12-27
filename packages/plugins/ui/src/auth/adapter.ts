/**
 * The dashboard's CONSUMER of the `EverAuthAdapter` — vendor-free identity + GitHub token access.
 *
 * Everything in the dashboard that needs "who is the user" or "a GitHub token" goes through this
 * thin wrapper, never through a vendor. It (a) caches the resolved identity for a session, (b) maps
 * any non-`AuthError` failure into a typed {@link AuthError} so callers can always branch on
 * `reason`, and (c) guarantees the GitHub token is NEVER persisted (it is held only transiently to
 * pass to Octokit — Principle 9, NFR-005).
 *
 * Grounding: design doc §68/§71.6; spec FR-012/FR-013; data-model "EverAuthAdapter identity".
 */
import { AuthError, isAuthError } from './contract.js';
import type {
  AuthErrorReason,
  EverAuthAdapter,
  CurrentUser,
  GitHubToken,
} from './contract.js';

/** A small façade over a resolved `EverAuthAdapter`, with session-scoped identity caching. */
export class DashboardAuth {
  readonly #adapter: EverAuthAdapter;
  #userCache: { user: CurrentUser | null } | undefined;

  /**
   * @param adapter - the resolved, vendor-free {@link EverAuthAdapter} (behind `AuthProviderRef`).
   * @throws TypeError if `adapter` does not expose the two contract operations — a misconfigured
   *   wiring is surfaced immediately at construction rather than as an opaque failure on first call.
   *   The check is additive: a conformant adapter (the only thing existing callers pass) is accepted
   *   unchanged.
   */
  constructor(adapter: EverAuthAdapter) {
    if (
      adapter == null ||
      typeof adapter.getCurrentUser !== 'function' ||
      typeof adapter.getGitHubToken !== 'function'
    ) {
      throw new TypeError(
        'DashboardAuth requires a EverAuthAdapter exposing getCurrentUser() and getGitHubToken().',
      );
    }
    this.#adapter = adapter;
  }

  /**
   * Resolve the current user, caching the result for the life of this instance. Returns `null` for
   * the unauthenticated state — callers MUST handle it (they decide prompt vs. hard-prereq once
   * FR-013 is ruled). Never throws for the merely-unauthenticated case.
   */
  async currentUser(): Promise<CurrentUser | null> {
    if (this.#userCache) return this.#userCache.user;
    try {
      const user = await this.#adapter.getCurrentUser();
      this.#userCache = { user };
      return user;
    } catch (err) {
      if (isAuthError(err) && err.reason === 'unauthenticated') {
        this.#userCache = { user: null };
        return null;
      }
      throw toAuthError(err, 'unauthenticated', 'Failed to resolve the current user.');
    }
  }

  /** `true` iff an identity is currently resolvable (a usable `0 login` has happened). */
  async isAuthenticated(): Promise<boolean> {
    return (await this.currentUser()) !== null;
  }

  /**
   * Obtain a GitHub token. The token is returned to the caller for immediate use (e.g. constructing
   * an Octokit client) and is NEVER cached or written anywhere by the dashboard. Rejects with a
   * typed {@link AuthError} whose `reason` distinguishes the access problem.
   */
  async githubToken(): Promise<GitHubToken> {
    try {
      return await this.#adapter.getGitHubToken();
    } catch (err) {
      throw toAuthError(err, 'token-unavailable', 'Failed to obtain a GitHub token.');
    }
  }

  /**
   * `true` once {@link currentUser} has resolved (to a user OR to `null`) for this instance, so a
   * caller can branch on cached-vs-cold without forcing a resolution. Additive; does not trigger I/O.
   */
  get hasResolvedUser(): boolean {
    return this.#userCache !== undefined;
  }

  /** Invalidate the cached identity (e.g. after a `0 login` / `0 logout` event). */
  reset(): void {
    this.#userCache = undefined;
  }
}

/**
 * Normalise any thrown value into an {@link AuthError}, preserving an existing one. Delegates to
 * {@link AuthError.from} so the wrapping rule (message format + `cause` preservation) lives in one
 * place.
 */
function toAuthError(
  err: unknown,
  fallbackReason: AuthErrorReason,
  fallbackMessage: string,
): AuthError {
  return AuthError.from(err, fallbackReason, fallbackMessage);
}

export { AuthError };
export type { EverAuthAdapter, CurrentUser, GitHubToken };
