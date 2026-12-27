/**
 * @ever-zero/client · src/auth.ts — credential resolution BY NAME, at request time (P9).
 *
 * Feature: 040-client-sdk · Product: framework (native-generic). Role: resolve the credential NAMED
 * by `authTokenRef` from the host environment, LAZILY at the first request (FR-005, NFR-005). The
 * resolved secret VALUE is never stored on the public client config, never serialized into any
 * response/error, and never logged — it lives only in the closure that attaches it to a request.
 *
 * VENDORED CONTRACT authoritative (docs/specs/040-client-sdk/contracts/client-sdk.ts). `authTokenRef`
 *   supersedes the older `AuthDescriptor` vocabulary (FR-014).
 *
 * TODO(Q4): resolution TIMING — default is LAZY (resolve at first request) so a creds-free open
 *   deployment needs no secret. A fail-fast-at-construct variant is a deferred research-open item.
 *
 * Constitution: P9 (secrets by name only).
 */

/**
 * A request-time credential resolver. Returns the secret VALUE for the configured name, or undefined
 * when there is no `authTokenRef` (a creds-free open deployment) or the name is unset in the
 * environment (the deployment surface decides whether that is a 401).
 */
export type CredentialResolver = () => string | undefined;

/**
 * Build a LAZY resolver bound to a credential name. The environment is read on each call (not at
 * construct) so the value is never captured on the config object (P9). Returns a no-op resolver when
 * `authTokenRef` is omitted (creds-free default).
 */
export function makeCredentialResolver(authTokenRef: string | undefined): CredentialResolver {
  if (authTokenRef === undefined) return () => undefined;
  return () => {
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
      ?.env;
    return env?.[authTokenRef];
  };
}
