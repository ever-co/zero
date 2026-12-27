/**
 * In-package re-export of the authoritative EverAuthAdapter contract.
 *
 * The source of truth lives at `src/auth/contract.ts` (and is mirrored from
 * `docs/specs/019-ui-plugin/contracts/ever-auth-adapter.ts`). This file exists so tooling/tests can
 * import the contract from the conventional `contracts/` location.
 */
export type {
  EverAuthAdapter,
  CurrentUser,
  GitHubToken,
  AuthErrorReason,
  AuthErrorShape,
} from '../src/auth/contract.js';
export { AuthError, isAuthError, AUTH_ERROR_REASONS } from '../src/auth/contract.js';
