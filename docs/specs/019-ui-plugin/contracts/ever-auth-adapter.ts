/**
 * Contract: EverAuthAdapter
 * Feature: 019-ui-plugin (@ever-zero/plugin-ui dashboard plugin)
 *
 * The small identity contract the @ever-zero/plugin-ui dashboard depends on. The dashboard NEVER imports
 * an auth vendor — it depends only on this interface (Constitution Principle 8; spec FR-012,
 * NFR-004). Exactly ONE adapter is resolved per deployment via the kernel's AuthProviderRef:
 *   - locally:  Better Auth (the framework default, §63) — a mounted GitHub-OAuth handler +
 *               token store behind `0 login`.
 *   - hosted:   a Clerk-backed adapter injected by one-app.ever.co (out of scope here).
 * The two NEVER run together — one auth system per deployment, no /api/auth collision (§68).
 *
 * Grounding: design doc §68, §71.6, Appendix L.4 Table 37 (auth = Better
 * Auth default). Spec FR-012/FR-013/FR-014, NFR-004/NFR-005.
 *
 * AS-SHIPPED ALIGNMENT (spec↔code): this contract is realized verbatim in `packages/plugins/ui`
 * (`src/auth/contract.ts`, re-exported from the in-package `contracts/ever-auth-adapter.ts`). The
 * shipped code ADDS, additively: `AuthError` as a throwable class (with an `ErrorOptions` `cause` and
 * an `AuthError.from(...)` normalizer), `AUTH_ERROR_REASONS` + `isAuthError`/`isAuthErrorReason`
 * guards, a session-caching fail-closed consumer `DashboardAuth` (`src/auth/adapter.ts`), and the
 * `everAuthAdapterFrom(resolvedProvider)` shim behind `AuthProviderRef` (`src/auth/tokens.ts`) that
 * fails closed (`token-unavailable`) when token retrieval is missing or returns an empty/non-string
 * value (NFR-013). The two operations + four reasons below are unchanged.
 */

/** The current user, as resolved by whichever adapter is mounted. */
export interface CurrentUser {
  /** Stable identifier for the user from the adapter. */
  readonly id: string;
  /** e.g. GitHub login — matches members in team.yml when present. */
  readonly handle?: string;
  readonly displayName?: string;
}

/**
 * A GitHub access token used for Octokit operations (read/list repos, create the project's
 * data repo, etc.). This is a SECRET: it MUST be obtained through this adapter / a secrets
 * provider and MUST NEVER be written to any ever-workspace file (Principle 9, NFR-005).
 */
export type GitHubToken = string;

/** Distinct, surfaceable failure modes (so access problems are not generic load failures). */
export type AuthErrorReason =
  | 'unauthenticated' // no identity yet — `0 login` has not produced a usable identity/token
  | 'token-unavailable' // identity exists but no GitHub token is available
  | 'token-revoked' // the previously-granted token was revoked
  | 'forbidden'; // the token lacks scope for the requested operation

export interface AuthError {
  readonly reason: AuthErrorReason;
  readonly message: string;
}

/**
 * The contract. Two operations only: "who is the user" + "get a GitHub token".
 * Implementations resolve behind AuthProviderRef; the dashboard calls only these.
 */
export interface EverAuthAdapter {
  /**
   * Identify the current user. Resolves to `null` (or rejects with `unauthenticated`) when no
   * usable identity exists yet — the dashboard MUST handle the unauthenticated state rather
   * than failing opaquely (Edge Cases).
   * [NEEDS CLARIFICATION — FR-013: is `0 login` a hard prerequisite for `0 ui`, or does the
   *  dashboard prompt to authenticate when this returns null?]
   */
  getCurrentUser(): Promise<CurrentUser | null>;

  /**
   * Obtain a GitHub token to act on the user's behalf. Rejects with an `AuthError` whose
   * `reason` distinguishes unauthenticated / token-unavailable / revoked / forbidden so the
   * dashboard can surface an access problem distinctly from a generic load failure.
   */
  getGitHubToken(): Promise<GitHubToken>;
}

/**
 * The token under which this contract is resolved by the kernel. Exactly one provider wins
 * per deployment (a "provider", §32). The dashboard depends on this ref, never on a vendor.
 * (Illustrative — the concrete ProviderRef machinery lives in @ever-zero/plugin, feature 001.)
 */
export declare const AuthProviderRef: unique symbol;
