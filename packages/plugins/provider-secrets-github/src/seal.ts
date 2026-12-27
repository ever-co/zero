/**
 * The libsodium SEALED-BOX port for GitHub Actions Secrets (051-secrets-providers, FR-016;
 * contracts/secrets-backends.ts §provider-secrets-github).
 *
 * GitHub requires every secret value to be sealed CLIENT-SIDE with the repo/org/environment
 * public key (`crypto_box_seal`, X25519 + XSalsa20-Poly1305) before the PUT — the API never
 * accepts a plaintext value. Node's `node:crypto` has no XSalsa20 sealed-box primitive, so the
 * sealer is an INJECTABLE PORT (`SealFn`): the default implementation dynamically imports the
 * OPTIONAL peer dependency `libsodium-wrappers` only when a REAL seal happens; tests inject a
 * deterministic fake and never touch the dependency (the dependency-free/dev-dep approach from
 * plan.md — the wrapper is never a hard install requirement of the monorepo).
 *
 * A missing sodium module surfaces a TYPED, actionable error naming the dependency — never a
 * silent fake seal (honest-limitation reporting, NFR-001-adjacent).
 */

/**
 * Seal `value` for the given base64-encoded public key; resolves to the base64 sealed blob GitHub's
 * `encrypted_value` field expects. Injectable — the default is {@link libsodiumSeal}.
 */
export type SealFn = (value: string, publicKeyB64: string) => Promise<string>;

/** Typed "the optional sealing dependency is not installed" signal (actionable, never silent). */
export class SealDependencyMissingError extends Error {
  readonly reason = 'seal-dependency-missing' as const;
  constructor(cause?: unknown) {
    super(
      'sealing a GitHub Actions secret requires the optional peer dependency "libsodium-wrappers" ' +
        '(GitHub mandates client-side crypto_box_seal) — install it: pnpm add libsodium-wrappers',
    );
    this.name = 'SealDependencyMissingError';
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** The minimal structural surface we need from libsodium-wrappers (kept local — no @types dep). */
interface SodiumLike {
  ready: Promise<unknown>;
  from_base64(b64: string, variant?: unknown): Uint8Array;
  to_base64(bytes: Uint8Array, variant?: unknown): string;
  crypto_box_seal(message: Uint8Array, publicKey: Uint8Array): Uint8Array;
  base64_variants?: { ORIGINAL?: unknown };
}

/**
 * The DEFAULT sealer: lazily import `libsodium-wrappers` (optional peer), await `ready`, and
 * `crypto_box_seal` the utf-8 value with the base64 public key. Import failure ⇒ the typed
 * {@link SealDependencyMissingError}.
 */
export const libsodiumSeal: SealFn = async (value, publicKeyB64) => {
  let sodium: SodiumLike;
  try {
    const mod = (await import('libsodium-wrappers')) as { default?: SodiumLike } & SodiumLike;
    sodium = (mod.default ?? mod) as SodiumLike;
    await sodium.ready;
  } catch (err) {
    throw new SealDependencyMissingError(err);
  }
  const original = sodium.base64_variants?.ORIGINAL;
  const key = sodium.from_base64(publicKeyB64, original);
  const sealed = sodium.crypto_box_seal(new TextEncoder().encode(value), key);
  return sodium.to_base64(sealed, original);
};
