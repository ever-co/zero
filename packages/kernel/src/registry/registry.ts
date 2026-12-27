/**
 * The typed capability registry (FR-003, FR-004, FR-010, FR-016; D3/D4).
 *
 * Two registration shapes — and only two (§32):
 *
 *   PROVIDER  (bind / resolve)        exactly one wins per ref
 *   CONTRIBUTION (contribute / contributions)   all accumulate, all active
 *
 * Resolution happens ONCE at boot; the request path never re-resolves
 * (FR-010, NFR-007, §75.3). `resolve` returns the SAME singleton instance on
 * repeated calls — there is no API to re-decide a winner per request.
 *
 * Implements `CapabilityRegistry` from contracts/kernel-api.ts.
 */

import type { ProviderRef, ExtensionPoint } from './token.js';
import type { Binding, Lifetime } from './lifetime.js';
import { DEFAULT_LIFETIME, asFactory, instantiate } from './lifetime.js';
import { ScopedBindings, ROOT_SCOPE } from './scope.js';
import { providerUnresolved, tokenRedeclared } from '../errors.js';

/** The public registry surface (contracts/kernel-api.ts §53-62). */
export interface CapabilityRegistry {
  bind<T>(ref: ProviderRef<T>, impl: T, lifetime?: Lifetime): void;
  resolve<T>(ref: ProviderRef<T>): T;
  contribute<T>(point: ExtensionPoint<T>, item: T): void;
  contributions<T>(point: ExtensionPoint<T>): readonly T[];
}

export interface RegistryOptions {
  /**
   * The context handed to a provider factory `impl(ctx)`. The kernel threads a
   * least-privilege `PluginContext` here (T041); tests may pass `{}`.
   */
  context?: unknown;
}

/** How {@link Registry.contributeKeyed} resolves two contributions sharing a key. */
export type KeyedCollisionPolicy = 'error' | 'last-wins';

/** Options for {@link Registry.contributeKeyed}. */
export interface KeyedContributionOptions {
  /** Collision policy when a key already exists. Default `'error'` (the safe choice). */
  policy?: KeyedCollisionPolicy;
  /** The contributing plugin, used to attribute an error or warning. */
  plugin?: string;
}

/** A `'last-wins'` override that {@link Registry.contributeKeyed} recorded as a warning. */
export interface KeyedCollision {
  /** The extension-point id the collision happened on. */
  point: string;
  /** The shared key. */
  key: string;
  /** The contribution that now wins for this key. */
  kept: unknown;
  /** The earlier contribution it replaced. */
  displaced: unknown;
  /** The plugin that contributed the winning item. */
  plugin: string;
}

/**
 * The concrete registry. The kernel owns one of these per boot. `bind` is called
 * during the resolve phase (the first/bail winner); `contribute` during the
 * register phase (every contribution accumulates).
 */
export class Registry implements CapabilityRegistry {
  private readonly providers = new ScopedBindings();
  private readonly accumulated = new Map<string, unknown[]>();
  /** Per-point `key → position` index backing {@link contributeKeyed}. */
  private readonly keyIndex = new Map<string, Map<string, number>>();
  /** `'last-wins'` overrides recorded by {@link contributeKeyed} (read via {@link keyedCollisions}). */
  private readonly collisions: KeyedCollision[] = [];
  private readonly context: unknown;

  constructor(options: RegistryOptions = {}) {
    this.context = options.context ?? {};
  }

  // --- Providers: exactly one wins per ref (first/bail) ---

  /**
   * Bind the single winning provider for `ref` in the root scope. Throws
   * TOKEN_REDECLARED if already bound in this scope (FR-016). Use
   * {@link bindScoped} for namespaced binding.
   */
  bind<T>(ref: ProviderRef<T>, impl: T, lifetime: Lifetime = DEFAULT_LIFETIME): void {
    this.bindScoped(ROOT_SCOPE, '<kernel>', ref, impl, lifetime);
  }

  /**
   * Bind a winning provider with full attribution. The kernel uses this so a
   * redeclaration error names the offending plugin + scope.
   */
  bindScoped<T>(
    scope: string,
    plugin: string,
    ref: ProviderRef<T>,
    impl: T | ((ctx: unknown) => T),
    lifetime: Lifetime = DEFAULT_LIFETIME,
  ): void {
    const binding: Binding<T> = {
      plugin,
      lifetime,
      factory: asFactory(impl),
    };
    this.providers.set(scope, ref.id, binding as Binding);
  }

  /**
   * Resolve the one bound provider for `ref`. Decided once at boot; never
   * re-decided per request (FR-010). A `singleton` returns the same instance on
   * every call. Throws PROVIDER_UNRESOLVED if nothing was bound.
   */
  resolve<T>(ref: ProviderRef<T>): T {
    return this.resolveScoped(ROOT_SCOPE, ref);
  }

  /** Resolve a provider from a specific scope. */
  resolveScoped<T>(scope: string, ref: ProviderRef<T>): T {
    const binding = this.providers.get(scope, ref.id) as Binding<T> | undefined;
    if (binding === undefined) {
      throw providerUnresolved(ref.id);
    }
    return instantiate(binding, this.context);
  }

  /**
   * Like {@link resolve} but returns `undefined` instead of throwing when `ref`
   * is unbound — for optional capabilities a caller probes for. Honors the
   * binding's lifetime exactly like {@link resolve} when present.
   */
  tryResolve<T>(ref: ProviderRef<T>, scope: string = ROOT_SCOPE): T | undefined {
    const binding = this.providers.get(scope, ref.id) as Binding<T> | undefined;
    return binding === undefined ? undefined : instantiate(binding, this.context);
  }

  /** Whether a provider is bound for `ref` (used to detect unresolved selections). */
  isBound<T>(ref: ProviderRef<T>, scope: string = ROOT_SCOPE): boolean {
    return this.providers.has(scope, ref.id);
  }

  /** Token ids of every provider bound in a scope (diagnostics / introspection). */
  boundIds(scope: string = ROOT_SCOPE): readonly string[] {
    return this.providers.idsInScope(scope);
  }

  // --- Contributions: all accumulate, all active (§32) ---

  /**
   * Accumulate one contribution against a point. All contributions are kept and
   * active simultaneously; none overrides another (FR-004).
   *
   * GOVERNANCE DECISION — duplicate keyed contributions (resolves the former
   * [NEEDS CLARIFICATION] at this site): the kernel cannot know the semantic
   * KEY of an arbitrary `T`, so the safe default for {@link contribute} is to
   * KEEP EVERY contribution and never silently drop or last-wins-clobber one —
   * hiding a collision would be the unsafe choice. A point owner that *does*
   * have a notion of key uses {@link contributeKeyed} to opt into an explicit,
   * attributable collision policy (default `'error'` = explicit-key-required;
   * `'last-wins'` available with a recorded warning). See research.md "Open
   * items routed to Governance".
   */
  contribute<T>(point: ExtensionPoint<T>, item: T): void {
    let list = this.accumulated.get(point.id);
    if (list === undefined) {
      list = [];
      this.accumulated.set(point.id, list);
    }
    list.push(item);
  }

  /**
   * Accumulate a contribution whose identity is a KEY derived by `keyOf`, with
   * an explicit collision policy when two contributions share a key:
   *
   *  - `'error'` (DEFAULT, the safe choice): a duplicate key throws
   *    TOKEN_REDECLARED, attributed to `plugin` and the point id. Forces the
   *    collision to be resolved in `ever.yml`/manifests rather than letting one
   *    plugin silently shadow another — the same first/bail discipline providers
   *    already enforce (§32, §33).
   *  - `'last-wins'`: the later contribution replaces the earlier one for that
   *    key, and the displacement is recorded as a {@link KeyedCollision} warning
   *    (readable via {@link keyedCollisions}) so the override is never silent.
   *
   * Storage is shared with {@link contribute}: keyed items still appear in
   * {@link contributions} in registration order, so existing readers are
   * unaffected. `keyOf` runs once per contribution and must be pure.
   */
  contributeKeyed<T>(
    point: ExtensionPoint<T>,
    item: T,
    keyOf: (item: T) => string,
    options: KeyedContributionOptions = {},
  ): void {
    const { policy = 'error', plugin = '<unknown>' } = options;
    const key = keyOf(item);

    let index = this.keyIndex.get(point.id);
    if (index === undefined) {
      index = new Map<string, number>();
      this.keyIndex.set(point.id, index);
    }

    const existingPos = index.get(key);
    if (existingPos === undefined) {
      // First contribution for this key — store and record its position.
      this.contribute(point, item);
      const list = this.accumulated.get(point.id)!;
      index.set(key, list.length - 1);
      return;
    }

    // Collision: a contribution with this key already exists.
    if (policy === 'error') {
      throw tokenRedeclared(`${point.id}#${key}`, plugin, '<extension-point>');
    }
    // last-wins: replace the stored item in place and record the displacement.
    const list = this.accumulated.get(point.id)!;
    const displaced = list[existingPos] as T;
    list[existingPos] = item;
    this.collisions.push({ point: point.id, key, kept: item, displaced, plugin });
  }

  /**
   * The collisions that {@link contributeKeyed} resolved via `'last-wins'`, in
   * occurrence order. Empty when no override happened. A host surfaces these as
   * warnings so a silent shadow never goes unnoticed.
   */
  keyedCollisions(): readonly KeyedCollision[] {
    return this.collisions;
  }

  /** All accumulated contributions for a point, in registration order (FR-004). */
  contributions<T>(point: ExtensionPoint<T>): readonly T[] {
    return (this.accumulated.get(point.id) as readonly T[] | undefined) ?? EMPTY;
  }

  /** Whether a point has at least one contribution (cheaper than reading them). */
  hasContributions<T>(point: ExtensionPoint<T>): boolean {
    const list = this.accumulated.get(point.id);
    return list !== undefined && list.length > 0;
  }

  /** Ids of every extension point that has accumulated contributions (diagnostics). */
  pointIds(): readonly string[] {
    return [...this.accumulated.keys()];
  }
}

/** Shared frozen empty array so `contributions()` never allocates on the empty path. */
const EMPTY: readonly never[] = Object.freeze([]);
