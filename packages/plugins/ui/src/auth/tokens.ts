/**
 * `AuthProviderRef` wiring for @ever-zero/plugin-ui.
 *
 * The dashboard depends on the resolved auth provider through the typed `AuthProviderRef` exported
 * by `@ever-zero/plugin` (one provider wins per ref, §32). It NEVER imports an auth vendor — the Better
 * Auth (local) / Clerk (hosted) implementations live in other packages and are bound by the kernel
 * at boot. Here we only re-export the ref and adapt the kernel-resolved `AuthProvider` shape to the
 * small `EverAuthAdapter` the dashboard actually calls.
 *
 * Grounding: design doc §68/§71.6; Constitution Principle 8; spec FR-012/NFR-004.
 */
import { AuthProviderRef } from '@ever-zero/plugin';
import type { AuthProvider } from '@ever-zero/plugin';

import { AuthError } from './contract.js';
import type { EverAuthAdapter, CurrentUser, GitHubToken } from './contract.js';

/** Re-export the kernel token the dashboard depends on (it provides NO auth provider of its own). */
export { AuthProviderRef };

/**
 * The shape a resolved `AuthProvider` is expected to expose for the dashboard's needs. The base
 * `AuthProvider` interface in `@ever-zero/plugin` is intentionally minimal (`authenticate?`), so the
 * concrete adapter packages augment it with these two operations. We accept this structural shape
 * and never reach for a vendor type.
 *
 * TODO(M2): once `@ever-zero/core` formalises the `AuthProvider` surface to include identity + token
 * retrieval, replace this structural widening with the core type directly.
 */
export interface ResolvedAuthLike extends AuthProvider {
  getCurrentUser?(): Promise<CurrentUser | null> | CurrentUser | null;
  getGitHubToken?(): Promise<GitHubToken> | GitHubToken;
}

/**
 * Adapt a kernel-resolved `AuthProvider` into the `EverAuthAdapter` the dashboard uses. If the
 * resolved provider does not expose the required operations, the adapter fails CLOSED with a typed
 * {@link AuthError} (`unauthenticated` / `token-unavailable`) rather than silently returning a fake
 * identity — an access problem must always surface distinctly (Edge Cases, NFR-005).
 */
export function everAuthAdapterFrom(resolved: ResolvedAuthLike | undefined): EverAuthAdapter {
  return {
    async getCurrentUser(): Promise<CurrentUser | null> {
      if (!resolved?.getCurrentUser) return null;
      return (await resolved.getCurrentUser()) ?? null;
    },
    async getGitHubToken(): Promise<GitHubToken> {
      if (!resolved?.getGitHubToken) {
        throw new AuthError(
          'token-unavailable',
          'No GitHub token is available: the resolved auth provider does not implement getGitHubToken().',
        );
      }
      const token = await resolved.getGitHubToken();
      // Reject anything that is not a usable token string — an empty string OR a non-string value a
      // misbehaving provider might return — so callers never hand a bogus credential to Octokit.
      if (typeof token !== 'string' || token.length === 0) {
        throw new AuthError(
          'token-unavailable',
          'The auth provider returned an empty or non-string GitHub token.',
        );
      }
      return token;
    },
  };
}
