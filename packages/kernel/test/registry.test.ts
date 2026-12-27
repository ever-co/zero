/**
 * Registry contract: providers (exactly one wins, boot-once), contributions
 * (all accumulate), scope isolation, and clobber detection.
 *
 * Covers acceptance scenarios #1 (selected provider binds), #3 (contributions
 * all kept), #8 (redeclaration is an error), #12 (resolved once at boot).
 */
import { describe, it, expect, vi } from 'vitest';
import {
  Registry,
  providerRef,
  extensionPoint,
  isToken,
  KernelError,
  isKernelError,
} from '../src/index.js';

interface GitProvider {
  host: string;
  clone(): string;
}

describe('Registry — providers (FR-003, acceptance #1)', () => {
  it('binds an impl and resolves it back by typed ref', () => {
    const ref = providerRef<GitProvider>('ever.git');
    const registry = new Registry();
    const impl: GitProvider = { host: 'github', clone: () => 'cloned' };

    registry.bind(ref, impl);

    const resolved = registry.resolve(ref);
    expect(resolved).toBe(impl);
    expect(resolved.clone()).toBe('cloned');
  });

  it('returns the SAME singleton instance on repeated resolve (boot-once, #12, FR-010)', () => {
    const ref = providerRef<{ id: number }>('ever.singleton');
    const registry = new Registry();
    // factory form: the registry must invoke it at most once for a singleton.
    const factory = vi.fn(() => ({ id: Math.random() }));
    registry.bindScoped('root', 'p', ref, factory, 'singleton');

    const first = registry.resolve(ref);
    const second = registry.resolve(ref);

    expect(first).toBe(second);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('re-invokes the factory for a `scoped` lifetime', () => {
    const ref = providerRef<{ n: number }>('ever.scoped');
    const registry = new Registry();
    let n = 0;
    const factory = vi.fn(() => ({ n: n++ }));
    registry.bindScoped('root', 'p', ref, factory, 'scoped');

    expect(registry.resolve(ref).n).toBe(0);
    expect(registry.resolve(ref).n).toBe(1);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('throws PROVIDER_UNRESOLVED when nothing is bound', () => {
    const ref = providerRef<GitProvider>('ever.missing');
    const registry = new Registry();

    try {
      registry.resolve(ref);
      expect.unreachable('resolve should throw');
    } catch (err) {
      expect(isKernelError(err)).toBe(true);
      expect((err as KernelError).code).toBe('PROVIDER_UNRESOLVED');
      expect((err as KernelError).token).toBe('ever.missing');
    }
  });

  it('threads the registry context into a provider factory', () => {
    const ref = providerRef<{ seen: unknown }>('ever.ctx');
    const ctx = { plugin: 'p', secret: 'masked' };
    const registry = new Registry({ context: ctx });
    registry.bindScoped('root', 'p', ref, (c) => ({ seen: c }), 'singleton');

    expect(registry.resolve(ref).seen).toBe(ctx);
  });
});

describe('Registry — clobber detection (FR-016, acceptance #8)', () => {
  it('redeclaring the same ref in the same scope throws TOKEN_REDECLARED', () => {
    const ref = providerRef<GitProvider>('ever.git');
    const registry = new Registry();
    registry.bindScoped('root', 'plugin-a', ref, { host: 'a', clone: () => '' });

    expect(() =>
      registry.bindScoped('root', 'plugin-b', ref, { host: 'b', clone: () => '' }),
    ).toThrow(KernelError);

    try {
      registry.bindScoped('root', 'plugin-b', ref, { host: 'b', clone: () => '' });
    } catch (err) {
      expect((err as KernelError).code).toBe('TOKEN_REDECLARED');
      // attribution names the offending plugin + token
      expect((err as KernelError).plugin).toBe('plugin-b');
      expect((err as KernelError).token).toBe('ever.git');
    }
  });

  it('the SAME ref in DIFFERENT scopes coexists (namespacing, FR-016)', () => {
    const ref = providerRef<GitProvider>('ever.git');
    const registry = new Registry();
    registry.bindScoped('scopeA', 'plugin-a', ref, { host: 'a', clone: () => 'A' });
    registry.bindScoped('scopeB', 'plugin-b', ref, { host: 'b', clone: () => 'B' });

    expect(registry.resolveScoped('scopeA', ref).host).toBe('a');
    expect(registry.resolveScoped('scopeB', ref).host).toBe('b');
  });

  it('isBound reflects scoped binding state', () => {
    const ref = providerRef<GitProvider>('ever.git');
    const registry = new Registry();
    expect(registry.isBound(ref)).toBe(false);
    registry.bind(ref, { host: 'x', clone: () => '' });
    expect(registry.isBound(ref)).toBe(true);
    expect(registry.isBound(ref, 'otherScope')).toBe(false);
  });
});

describe('Registry — contributions (FR-004, acceptance #3)', () => {
  it('accumulates every contribution; none overrides another, order preserved', () => {
    const point = extensionPoint<string>('ever.protocol');
    const registry = new Registry();

    registry.contribute(point, 'rest');
    registry.contribute(point, 'graphql');
    registry.contribute(point, 'mcp');

    expect(registry.contributions(point)).toEqual(['rest', 'graphql', 'mcp']);
  });

  it('keeps duplicate items (accumulation does not de-dup — point owner resolves conflicts)', () => {
    const point = extensionPoint<{ path: string }>('ever.routes');
    const registry = new Registry();
    registry.contribute(point, { path: '/graphql' });
    registry.contribute(point, { path: '/graphql' });

    expect(registry.contributions(point)).toHaveLength(2);
  });

  it('returns an empty array for a point with no contributions', () => {
    const point = extensionPoint<number>('ever.empty');
    expect(new Registry().contributions(point)).toEqual([]);
  });

  it('providers and contributions are independent stores', () => {
    const registry = new Registry();
    const pref = providerRef<number>('shared.id');
    const point = extensionPoint<number>('shared.id'); // same id, different shape
    registry.bind(pref, 7);
    registry.contribute(point, 1);
    registry.contribute(point, 2);

    expect(registry.resolve(pref)).toBe(7);
    expect(registry.contributions(point)).toEqual([1, 2]);
  });
});

describe('token helpers', () => {
  it('isToken narrows objects with a string id', () => {
    expect(isToken(providerRef('a'))).toBe(true);
    expect(isToken(extensionPoint('b'))).toBe(true);
    expect(isToken({ id: 5 })).toBe(false);
    expect(isToken(null)).toBe(false);
    expect(isToken('a')).toBe(false);
  });

  // FR-022: the kernel's providerRef/extensionPoint factories are
  // structurally identical to @ever-zero/plugin's defineToken/definePoint and MUST
  // freeze the returned token so its id (the selection/accumulation key) is
  // immutable after minting — a mutated id would silently re-target resolution.
  it('providerRef freezes the returned token so its id is immutable (FR-022)', () => {
    const ref = providerRef<GitProvider>('ever.frozen');
    expect(Object.isFrozen(ref)).toBe(true);
    // A mutation attempt must not change the selection key.
    expect(() => {
      // @ts-expect-error id is readonly at the type level; this proves the runtime freeze too.
      ref.id = 'ever.hijacked';
    }).toThrow(TypeError);
    expect(ref.id).toBe('ever.frozen');
  });

  it('extensionPoint freezes the returned token so its id is immutable (FR-022)', () => {
    const point = extensionPoint<string>('ever.frozen.point');
    expect(Object.isFrozen(point)).toBe(true);
    expect(() => {
      // @ts-expect-error id is readonly at the type level; this proves the runtime freeze too.
      point.id = 'ever.hijacked.point';
    }).toThrow(TypeError);
    expect(point.id).toBe('ever.frozen.point');
  });
});
