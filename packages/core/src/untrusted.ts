/**
 * `Untrusted<T>` — the by-construction brand for hostile input.
 * @ever-zero/core · packages/core/src/untrusted.ts
 *
 * Model output and grounding data are typed `Untrusted<>` so the surrounding runtime
 * CANNOT accidentally treat them as trusted/executable (NFR-007; Constitution Principle 5;
 * Appendix F). The brand carries **no enforcement** — it is a compile-time marker only.
 * The policy gate / sandbox (feature 016) does the actual enforcement; smuggling enforcement
 * in here would be scope creep (NFR-005, plan "Untrusted typing without over-reach").
 */

/** Phantom-only symbol; never present at runtime, never read. */
declare const UNTRUSTED: unique symbol;

/**
 * A value of type `T` branded untrusted. Structurally `T`, but the brand forces an
 * explicit {@link unwrap} (or re-validation) before any path can consume it as trusted.
 * The brand is erased at runtime — `brandUntrusted(x)` returns the very same reference.
 */
export type Untrusted<T> = T & { readonly [UNTRUSTED]: true };

/**
 * Brand a value untrusted. Pure type-level marking — NO copying, NO validation, NO policy.
 * Adapters returning model/grounding data wrap it with this so the runtime sees the brand.
 */
export function brandUntrusted<T>(value: T): Untrusted<T> {
  return value as Untrusted<T>;
}

/**
 * The single, explicit trust boundary: strip the brand to obtain the raw `T`.
 *
 * This is intentionally the ONLY way to drop the brand. It performs no validation and no
 * policy check — calling it is a deliberate assertion by the caller (e.g. the policy gate,
 * feature 016) that the value has been cleared. On the request path the runtime should
 * re-validate against the `Output.schema` before unwrapping (§75.3 VALIDATE).
 */
export function unwrap<T>(value: Untrusted<T>): T {
  return value as T;
}

/** Type guard helper: every value is structurally assignable, so this is a pure brand assert. */
export function isUntrusted<T>(_value: Untrusted<T>): _value is Untrusted<T> {
  return true;
}

/**
 * Transform an {@link Untrusted} value WITHOUT dropping the brand: the result stays `Untrusted`,
 * so the trust boundary is still {@link unwrap}. Use this when an adapter needs to derive one
 * untrusted shape from another (e.g. project a grounding record) without minting trust.
 *
 * This is pure plumbing — it neither validates nor clears policy. The mapper receives the raw `T`
 * and its result is re-branded. Prefer this over `brandUntrusted(fn(unwrap(x)))` so an accidental
 * `unwrap` (which would launder away the brand) never appears on the path.
 *
 * @param value  the untrusted input
 * @param fn     a pure transform from the inner `T` to a new inner `U`
 * @returns      the transformed value, still branded {@link Untrusted}
 */
export function mapUntrusted<T, U>(
  value: Untrusted<T>,
  fn: (inner: T) => U,
): Untrusted<U> {
  return brandUntrusted(fn(value as T));
}
