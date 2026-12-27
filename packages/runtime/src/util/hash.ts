/**
 * Small, dependency-free hash helpers shared across the runtime band.
 *
 * FNV-1a (32-bit) is used wherever the runtime needs a STABLE, deterministic, non-cryptographic
 * digest of a short string: the replay seed (`pipeline/resolve.ts`) and distilled-template ids
 * (`tiers/distill.ts`). It is small, allocation-free, and yields the SAME value for the same input
 * across runs/hosts — exactly what deterministic replay (§15.2, NFR-002) and stable template ids
 * (§8, §10) require. It is NOT a security primitive; cache/data-version hashing uses SHA-256
 * (`cache/key.ts`, `pipeline/ground.ts`).
 *
 * Centralized here so the two prior copies of the algorithm share one tested implementation (DRY).
 */

/** The FNV-1a 32-bit offset basis. */
const FNV_OFFSET_BASIS = 0x811c9dc5;
/** The FNV-1a 32-bit prime. */
const FNV_PRIME = 0x01000193;

/**
 * Compute the FNV-1a 32-bit hash of `input` as a non-negative integer in `[0, 2^32)`.
 *
 * Deterministic and order-sensitive over the UTF-16 code units of `input`. Identical to the prior
 * inline implementations in `resolve.ts`/`distill.ts` (same constants, same `>>> 0` normalization),
 * so callers observe byte-for-byte the same values.
 *
 * @param input the string to digest
 * @returns the hash as an unsigned 32-bit integer
 */
export function fnv1a32(input: string): number {
  let h = FNV_OFFSET_BASIS;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, FNV_PRIME);
  }
  return h >>> 0;
}

/**
 * Compute the FNV-1a 32-bit hash of `input` as a compact base-36 string. Useful for short, stable
 * identifier fragments (e.g. distilled-template ids). Equivalent to `fnv1a32(input).toString(36)`.
 *
 * @param input the string to digest
 * @returns the hash rendered in base 36 (lowercase alphanumerics)
 */
export function fnv1a32Base36(input: string): string {
  return fnv1a32(input).toString(36);
}
