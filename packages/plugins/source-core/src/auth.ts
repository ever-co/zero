/**
 * @ever-zero/source-core — by-reference credential resolution (FR-020).
 *
 * Every credential a DataSource uses is supplied by NAME (e.g. `tokenEnv: DATABASE_URL`) and resolved
 * through the kernel's secrets provider at boot — NEVER stored as a literal in `ever.yml` (FR-020,
 * Principle 9). Adapters receive a `SecretResolver` (the kernel's `ctx.secret`) and call
 * `requireSecret()`; a missing secret fails CLOSED with a typed error (never an unauthenticated
 * fallback, never a fabricated value).
 */

/** The by-name secret lookup the kernel injects into a DataSource factory (FR-020). */
export type SecretResolver = (name: string) => string | undefined;

/** Error thrown when a required by-reference credential is absent. Fails closed (never unauthenticated). */
export class MissingSecretError extends Error {
  readonly secretName: string;
  constructor(secretName: string, sourceId: string) {
    super(`DataSource '${sourceId}' requires secret '${secretName}', which is not set (FR-020)`);
    this.name = 'MissingSecretError';
    this.secretName = secretName;
  }
}

/**
 * Resolve a required secret by name, or throw `MissingSecretError`. An empty string reads as unset
 * (matching the repo's env convention), so a blank env var never passes as a real credential.
 */
export function requireSecret(secret: SecretResolver, name: string, sourceId: string): string {
  const value = secret(name);
  if (value === undefined || value === '') {
    throw new MissingSecretError(name, sourceId);
  }
  return value;
}

/**
 * Resolve an optional secret by name (undefined/empty → undefined). For sources with an optional
 * credential (e.g. an anonymous read tier).
 */
export function optionalSecret(secret: SecretResolver, name: string): string | undefined {
  const value = secret(name);
  return value === undefined || value === '' ? undefined : value;
}
