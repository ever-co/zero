/**
 * Typed-token machinery (D2; data-model §76-91).
 *
 * `ProviderRef<T>` and `ExtensionPoint<T>` carry a phantom type `T` so that
 * `registry.resolve(ref)` returns `T` and `registry.contributions(point)`
 * returns `readonly T[]` — without `T` ever existing at runtime. Tokens are
 * imported, never referenced by string, so a typo is a compile error, not a
 * silent runtime miss (FR-002, FR-020).
 *
 * The phantom symbols are declared (not constructed) so two tokens with the same
 * `id` but different `T` are distinguishable types, while remaining a plain
 * `{ id }` object at runtime — exactly the contract in
 * docs/specs/.../contracts/plugin-surface.ts §16-30.
 */

declare const __provider: unique symbol;
declare const __point: unique symbol;

/** A token identifying ONE swappable capability. Exactly one provider wins (§32). */
export interface ProviderRef<T> {
  readonly id: string;
  /** phantom — never present at runtime; gives compile-time type inference. */
  readonly [__provider]?: T;
}

/** A token identifying an ACCUMULATING capability. Many contributions coexist (§32). */
export interface ExtensionPoint<T> {
  readonly id: string;
  /** phantom — never present at runtime. */
  readonly [__point]?: T;
}

/**
 * Recover the phantom value type a token carries: `TokenType<ProviderRef<T>>` is
 * `T`. Lets downstream generic code name a token's payload type without manually
 * re-stating it. Purely a compile-time helper (the phantom never exists at runtime).
 */
export type TokenType<Tok> =
  Tok extends ProviderRef<infer T> ? T : Tok extends ExtensionPoint<infer T> ? T : never;

/**
 * Reject an obviously-invalid token id at construction. A token id must be a
 * non-empty, non-blank string — an empty id silently collides with every other
 * empty id in a scope, which is exactly the kind of typo the typed-token design
 * exists to prevent (FR-002, FR-020). Normal dotted ids (`ever.git.provider`)
 * pass unchanged, so existing callers are unaffected.
 */
function assertTokenId(id: string, kind: 'providerRef' | 'extensionPoint'): void {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new TypeError(
      `${kind}(id): a token id must be a non-empty string; received ${JSON.stringify(id)}.`,
    );
  }
}

/**
 * Construct a provider token. Authors normally import the pre-made refs from
 * `@ever-zero/plugin`; this helper exists so the kernel and its tests can mint refs
 * with the correct phantom type.
 *
 * @throws TypeError if `id` is empty/blank — a token id must uniquely name a
 *   capability (FR-002). All previously-valid ids continue to work.
 */
export function providerRef<T>(id: string): ProviderRef<T> {
  assertTokenId(id, 'providerRef');
  // Frozen so the id (the kernel's selection key) is immutable after minting,
  // mirroring @ever-zero/plugin's defineToken (FR-022 "MUST freeze the returned token").
  return Object.freeze({ id });
}

/**
 * Construct an extension-point token (accumulating).
 *
 * @throws TypeError if `id` is empty/blank (see {@link providerRef}).
 */
export function extensionPoint<T>(id: string): ExtensionPoint<T> {
  assertTokenId(id, 'extensionPoint');
  // Frozen so the id (the kernel's accumulation key) is immutable after minting,
  // mirroring @ever-zero/plugin's definePoint (FR-022 "MUST freeze the returned token").
  return Object.freeze({ id });
}

/** Narrow runtime check: is this value a typed token (provider OR point)? */
export function isToken(value: unknown): value is { id: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof (value as { id: unknown }).id === 'string'
  );
}
