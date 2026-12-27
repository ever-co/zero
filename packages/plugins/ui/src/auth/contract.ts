/**
 * The `EverAuthAdapter` contract the @ever-zero/plugin-ui dashboard depends on — VENDOR-FREE.
 *
 * This is the in-package, authoritative copy of `docs/specs/019-ui-plugin/contracts/ever-auth-adapter.ts`.
 * The dashboard NEVER imports an auth vendor (Better Auth / Clerk); it depends only on these two
 * operations — "who is the user" + "get a GitHub token" — and on the typed `AuthProviderRef`
 * exported by `@ever-zero/plugin` (Constitution Principle 8; spec FR-012/FR-013/FR-014, NFR-004/NFR-005).
 *
 * Exactly ONE adapter is resolved per deployment behind `AuthProviderRef` (Better Auth locally,
 * Clerk hosted — never both, no `/api/auth` collision). The two implementations live in OTHER
 * packages; only this interface lives here.
 *
 * Grounding: design doc §68, §71.6, Appendix L.4 Table 37.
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
 * A GitHub access token used for Octokit operations (read/list repos, create the project's data
 * repo, etc.). This is a SECRET: it MUST be obtained through this adapter / a secrets provider and
 * MUST NEVER be written to any ever-workspace file (Principle 9, NFR-005).
 */
export type GitHubToken = string;

/** Distinct, surfaceable failure modes (so access problems are not generic load failures). */
export type AuthErrorReason =
  | 'unauthenticated' // no identity yet — `0 login` has not produced a usable identity/token
  | 'token-unavailable' // identity exists but no GitHub token is available
  | 'token-revoked' // the previously-granted token was revoked
  | 'forbidden'; // the token lacks scope for the requested operation

/** The shape an `AuthError` carries. */
export interface AuthErrorShape {
  readonly reason: AuthErrorReason;
  readonly message: string;
}

/**
 * A typed, throwable auth error. The dashboard rejects token requests with this so callers can
 * branch on `reason` (an access problem) distinctly from a generic load failure (Edge Cases).
 */
export class AuthError extends Error implements AuthErrorShape {
  override readonly name = 'AuthError';
  readonly reason: AuthErrorReason;

  /**
   * @param reason - the distinct, surfaceable failure mode (see {@link AuthErrorReason}).
   * @param message - a human-readable explanation.
   * @param options - optional {@link ErrorOptions}; pass `{ cause }` to preserve the originating
   *   error for diagnostics. Additive — existing two-argument callers are unaffected.
   */
  constructor(reason: AuthErrorReason, message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
    // Preserve the prototype chain across the ES target down-leveling.
    Object.setPrototypeOf(this, AuthError.prototype);
  }

  /**
   * Build an {@link AuthError} from an arbitrary thrown value, preserving an existing one unchanged
   * and otherwise wrapping the detail (and `cause`) under the given fallback `reason`/`message`.
   * Additive convenience so callers don't re-implement this normalisation.
   */
  static from(
    value: unknown,
    fallbackReason: AuthErrorReason,
    fallbackMessage: string,
  ): AuthError {
    if (isAuthError(value)) return value;
    const detail = value instanceof Error ? value.message : String(value);
    return new AuthError(fallbackReason, `${fallbackMessage} (${detail})`, { cause: value });
  }
}

/** Narrowing guard for an unknown rejection value. */
export function isAuthError(value: unknown): value is AuthError {
  return value instanceof AuthError;
}

/** Type guard: is `value` one of the known {@link AuthErrorReason}s? Useful when parsing/validating. */
export function isAuthErrorReason(value: unknown): value is AuthErrorReason {
  return typeof value === 'string' && (AUTH_ERROR_REASONS as readonly string[]).includes(value);
}

/** The full set of reasons, for exhaustive validation / tests. */
export const AUTH_ERROR_REASONS: readonly AuthErrorReason[] = [
  'unauthenticated',
  'token-unavailable',
  'token-revoked',
  'forbidden',
] as const;

/**
 * The contract. Two operations only: "who is the user" + "get a GitHub token".
 * Implementations resolve behind `AuthProviderRef`; the dashboard calls only these.
 */
export interface EverAuthAdapter {
  /**
   * Identify the current user. Resolves to `null` when no usable identity exists yet — the
   * dashboard MUST handle the unauthenticated state rather than failing opaquely (Edge Cases).
   *
   * FR-013: `0 login` is NOT a hard prerequisite — when this returns `null`
   * the dashboard serves read-only views + prompts to authenticate (prompt, don't hard-block).
   */
  getCurrentUser(): Promise<CurrentUser | null>;

  /**
   * Obtain a GitHub token to act on the user's behalf. Rejects with an {@link AuthError} whose
   * `reason` distinguishes unauthenticated / token-unavailable / revoked / forbidden so the
   * dashboard can surface an access problem distinctly from a generic load failure.
   */
  getGitHubToken(): Promise<GitHubToken>;
}
