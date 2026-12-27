/**
 * Provider lifetimes — awilix-style (D3; §31).
 *
 *   singleton — one instance for the kernel's life (the default).
 *   scoped    — instantiated per scope; the kernel resolves the winner once at
 *               boot but a `scoped` binding is re-created when a new scope asks.
 *
 * The kernel resolves the *winning* provider exactly once at boot (FR-010); the
 * lifetime governs how many times that winner's factory is INVOKED, not how many
 * times resolution is RE-DECIDED. Resolution is never re-decided per request
 * (§75.3).
 */

export type Lifetime = 'singleton' | 'scoped';

export const DEFAULT_LIFETIME: Lifetime = 'singleton';

/** A bound provider entry: either a concrete impl or a factory over a context. */
export interface Binding<T = unknown> {
  /** Owning plugin name — for redeclaration attribution (FR-016). */
  readonly plugin: string;
  readonly lifetime: Lifetime;
  /** The factory that produces an instance. For an eager impl this just returns it. */
  readonly factory: (ctx: unknown) => T;
  /** Memoized singleton instance once first resolved. */
  instance?: T;
  /** Whether `instance` has been computed (distinguishes a cached `undefined`). */
  resolved?: boolean;
}

/**
 * Produce an instance from a binding, honoring its lifetime.
 *  - singleton: compute once, memoize on the binding. If the factory throws, the
 *    binding stays unresolved so the next call retries (a half-built singleton is
 *    never cached).
 *  - scoped: compute fresh each call (the caller owns the scope boundary).
 */
export function instantiate<T>(binding: Binding<T>, ctx: unknown): T {
  if (binding.lifetime === 'singleton') {
    if (!binding.resolved) {
      // Compute, THEN flag resolved — so a throwing factory leaves the binding
      // unresolved and the cached `instance` slot untouched.
      const value = binding.factory(ctx);
      binding.instance = value;
      binding.resolved = true;
      return value;
    }
    return binding.instance as T;
  }
  // scoped — fresh instance per resolution within its scope.
  return binding.factory(ctx);
}

/**
 * Type guard distinguishing a factory `(ctx) => T` from a concrete eager impl
 * `T`. Used by {@link asFactory} so the impl-vs-factory branch is a checked
 * narrowing rather than an unguarded cast.
 */
function isFactory<T>(impl: T | ((ctx: unknown) => T)): impl is (ctx: unknown) => T {
  return typeof impl === 'function';
}

/**
 * Normalize an impl-or-factory into a factory function. A concrete impl is
 * wrapped in a constant factory; a factory passes through unchanged.
 */
export function asFactory<T>(impl: T | ((ctx: unknown) => T)): (ctx: unknown) => T {
  return isFactory(impl) ? impl : () => impl;
}
