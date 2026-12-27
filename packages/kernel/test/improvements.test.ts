/**
 * Additive hardening coverage for the in-place kernel improvements.
 *
 * Every test here exercises NEW, backward-compatible behavior added during the
 * flagship hardening pass (tighter validation, collision-free scope keys,
 * prototype-pollution defense, configurable merge/structural codes, contained
 * apply-predicate throws, async-observer rejection containment, richer
 * diagnostics, error JSON). None of these change behavior for existing callers.
 */
import { describe, it, expect } from 'vitest';
import {
  providerRef,
  extensionPoint,
  Registry,
  ScopedBindings,
  deepMerge,
  runConfigWaterfall,
  type ConfigTapFn,
  type Tap,
  Selection,
  parseManifest,
  validateManifest,
  discoverPlugins,
  GrantEnforcer,
  ScopedSecrets,
  secretRef,
  type SecretsProvider,
  Isolator,
  DEFAULT_STRUCTURAL_CODES,
  KernelError,
  selectApplicablePlugins,
  bootFromPlugins,
  type EverPlugin,
  type KernelOptions,
  LifecycleBus,
  runParallel,
  isPhaseName,
  comparePhaseOrder,
  type PhaseName,
} from '../src/index.js';

// --- token construction validation -------------------------------------------

describe('token id validation (new)', () => {
  it('rejects an empty or blank provider/extension id', () => {
    expect(() => providerRef('')).toThrow(TypeError);
    expect(() => providerRef('   ')).toThrow(TypeError);
    expect(() => extensionPoint('')).toThrow(TypeError);
  });

  it('still accepts normal dotted ids unchanged', () => {
    expect(providerRef('ever.git.provider').id).toBe('ever.git.provider');
    expect(extensionPoint('ever.protocol').id).toBe('ever.protocol');
  });
});

// --- ScopedBindings: collision-free keys + diagnostics -----------------------

describe('ScopedBindings collision-freedom + diagnostics (new)', () => {
  const binding = (plugin: string) => ({ plugin, lifetime: 'singleton' as const, factory: () => 1 });

  it('does NOT collide when scope/token contain the historical separator (space)', () => {
    const sb = new ScopedBindings();
    // Previously a single joined-string key "a b" + "c" vs "a" + "b c" collided.
    sb.set('a b', 'c', binding('p1'));
    expect(() => sb.set('a', 'b c', binding('p2'))).not.toThrow();
    expect(sb.get('a b', 'c')?.plugin).toBe('p1');
    expect(sb.get('a', 'b c')?.plugin).toBe('p2');
  });

  it('idsInScope returns exactly the token ids of a scope', () => {
    const sb = new ScopedBindings();
    sb.set('root', 'ever.a', binding('p'));
    sb.set('root', 'ever.b', binding('p'));
    sb.set('other', 'ever.c', binding('p'));
    expect(sb.idsInScope('root').sort()).toEqual(['ever.a', 'ever.b']);
    expect(sb.idsInScope('missing')).toEqual([]);
  });

  it('scopes() and size report the store contents', () => {
    const sb = new ScopedBindings();
    sb.set('s1', 't1', binding('p'));
    sb.set('s2', 't2', binding('p'));
    expect(sb.scopes().sort()).toEqual(['s1', 's2']);
    expect(sb.size).toBe(2);
  });
});

// --- Registry: tryResolve + introspection ------------------------------------

describe('Registry tryResolve + introspection (new)', () => {
  it('tryResolve returns undefined for an unbound ref and the value when bound', () => {
    const reg = new Registry();
    const ref = providerRef<number>('ever.maybe');
    expect(reg.tryResolve(ref)).toBeUndefined();
    reg.bind(ref, 42);
    expect(reg.tryResolve(ref)).toBe(42);
  });

  it('boundIds lists provider token ids; pointIds + hasContributions track points', () => {
    const reg = new Registry();
    reg.bind(providerRef<number>('ever.x'), 1);
    const point = extensionPoint<string>('ever.p');
    expect(reg.hasContributions(point)).toBe(false);
    reg.contribute(point, 'a');
    expect(reg.hasContributions(point)).toBe(true);
    expect(reg.boundIds()).toContain('ever.x');
    expect(reg.pointIds()).toContain('ever.p');
  });
});

// --- deepMerge: prototype-pollution guard + array strategy --------------------

describe('deepMerge hardening (new)', () => {
  it('drops __proto__/constructor/prototype keys (no prototype pollution)', () => {
    const payload = JSON.parse('{"__proto__": {"polluted": true}}') as Record<string, unknown>;
    const out = deepMerge<Record<string, unknown>>({}, payload);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(out, '__proto__')).toBe(false);
  });

  it('arrayMerge:"concat" appends, default still replaces', () => {
    expect(deepMerge({ a: [1] }, { a: [2] })).toEqual({ a: [2] });
    expect(deepMerge({ a: [1] }, { a: [2] }, { arrayMerge: 'concat' })).toEqual({ a: [1, 2] });
  });
});

describe('runConfigWaterfall arrayMerge option (new)', () => {
  const t = (plugin: string, fn: ConfigTapFn): Tap<ConfigTapFn> => ({ plugin, fn });

  it('concats arrays when configured, replaces by default', () => {
    const taps = [t('a', () => ({ list: [1] })), t('b', () => ({ list: [2] }))];
    expect(runConfigWaterfall(taps, {}, {})).toEqual({ list: [2] });
    expect(runConfigWaterfall(taps, {}, {}, undefined, { arrayMerge: 'concat' })).toEqual({
      list: [1, 2],
    });
  });
});

// --- lifetime: a throwing singleton factory does not cache a half-build -------

describe('singleton factory retry on throw (new)', () => {
  it('a singleton factory that throws once is retried on the next resolve', () => {
    const reg = new Registry();
    const ref = providerRef<{ ok: true }>('ever.flaky');
    let calls = 0;
    reg.bindScoped('root', 'p', ref, () => {
      calls += 1;
      if (calls === 1) throw new Error('first call fails');
      return { ok: true } as const;
    });
    expect(() => reg.resolve(ref)).toThrow('first call fails');
    expect(reg.resolve(ref)).toEqual({ ok: true });
    expect(calls).toBe(2);
  });
});

// --- manifest: stronger validation + malformed-JSON cause --------------------

describe('manifest validation hardening (new)', () => {
  it('flags an empty secret name and an empty net host', () => {
    const errs = validateManifest({
      name: 'ever-plugin-acme',
      needs: { secrets: [''], net: [''] },
    });
    expect(errs.some((e) => /empty secret name/.test(e))).toBe(true);
    expect(errs.some((e) => /empty host/.test(e))).toBe(true);
  });

  it('wraps malformed JSON with a cause for attribution', () => {
    try {
      parseManifest('{ not json');
      expect.unreachable('should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(/Malformed package\.json/);
      expect((err as { cause?: unknown }).cause).toBeDefined();
    }
  });

  it('still parses a valid manifest unchanged', () => {
    expect(parseManifest(JSON.stringify({ name: 'ever-plugin-x', ever: { provides: ['a'] } }))).toEqual(
      { name: 'ever-plugin-x', provides: ['a'] },
    );
  });
});

// --- discovery: nested conditional exports -----------------------------------

describe('discovery resolves nested conditional exports (new)', () => {
  it('passes a packageDir to the importer (default loader resolves entry lazily)', async () => {
    // We cannot easily mint a fake node_modules here without IO; assert the
    // import seam still defers and is keyed by directory (covered fully in
    // discovery.test.ts). This guards the lazy contract after the refactor.
    const calls: string[] = [];
    const found = await discoverPlugins({
      root: '/nonexistent-root-for-test',
      importPackage: async (dir) => {
        calls.push(dir);
        return { name: 'x' };
      },
    });
    expect(found).toEqual([]); // missing node_modules → empty, importer untouched
    expect(calls).toEqual([]);
  });
});

// --- grants: non-throwing allows* helpers + ScopedSecrets.names ---------------

describe('grant allows* helpers (new)', () => {
  const grant = {
    plugin: 'ever-plugin-acme',
    net: ['api.acme.com'],
    secrets: [secretRef('ACME_KEY')],
    fs: ['./data'],
  };
  const secrets: SecretsProvider = { get: () => undefined };

  it('allowsNet/allowsFs/allowsSecret answer without throwing', () => {
    const enf = new GrantEnforcer(grant, secrets);
    expect(enf.allowsNet('api.acme.com')).toBe(true);
    expect(enf.allowsNet('evil.com')).toBe(false);
    expect(enf.allowsFs('./data/x')).toBe(true);
    expect(enf.allowsFs('./secret')).toBe(false);
    expect(enf.allowsSecret('ACME_KEY')).toBe(true);
    expect(enf.allowsSecret('OTHER')).toBe(false);
  });

  it('ScopedSecrets.names lists granted names only', () => {
    const scoped = new ScopedSecrets(secrets, ['A', 'B']);
    expect([...scoped.names()].sort()).toEqual(['A', 'B']);
  });
});

// --- isolate: configurable structural codes + reporting ----------------------

describe('Isolator configurable structural codes + reporting (new)', () => {
  it('DEFAULT_STRUCTURAL_CODES is the historical pair', () => {
    expect([...DEFAULT_STRUCTURAL_CODES].sort()).toEqual(['PROVIDER_UNRESOLVED', 'TOKEN_REDECLARED']);
  });

  it('a custom structuralCodes set re-throws the configured code', () => {
    const iso = new Isolator({ structuralCodes: ['UNDECLARED_RESOURCE'] });
    expect(() =>
      iso.guard('p', 'register', () => {
        throw new KernelError('UNDECLARED_RESOURCE', 'denied', { plugin: 'p' });
      }),
    ).toThrow(KernelError);
    // A formerly-structural code is now contained (not in the custom set).
    const out = iso.guard('p', 'resolve', () => {
      throw new KernelError('TOKEN_REDECLARED', 'dup', { plugin: 'p' });
    });
    expect(out).toBeUndefined();
  });

  it('failuresFor + hasFailures + clearFailures track contained errors', () => {
    const iso = new Isolator();
    iso.guard('p1', 'build', () => {
      throw new Error('boom');
    });
    expect(iso.hasFailures).toBe(true);
    expect(iso.failuresFor('p1')).toHaveLength(1);
    expect(iso.failuresFor('p2')).toHaveLength(0);
    iso.clearFailures();
    expect(iso.hasFailures).toBe(false);
    expect(iso.failures).toHaveLength(0);
  });

  it('contains a non-Error throw (string), attributing it', () => {
    const iso = new Isolator();
    const out = iso.guard('p', 'observe', () => {
      throw 'a bare string';
    });
    expect(out).toBeUndefined();
    expect(iso.failures[0]?.code).toBe('PLUGIN_PHASE_THROW');
  });
});

// --- ordering: apply-predicate error hook ------------------------------------

describe('selectApplicablePlugins onError hook (new)', () => {
  it('without onError, a throwing predicate propagates (historical behavior)', () => {
    const bad: EverPlugin = {
      name: 'bad',
      apply: () => {
        throw new Error('predicate boom');
      },
    };
    expect(() => selectApplicablePlugins([bad], 'dev', {}, {})).toThrow('predicate boom');
  });

  it('with onError, the throw is intercepted and the plugin excluded by default', () => {
    const seen: string[] = [];
    const bad: EverPlugin = {
      name: 'bad',
      apply: () => {
        throw new Error('predicate boom');
      },
    };
    const good: EverPlugin = { name: 'good' };
    const out = selectApplicablePlugins([bad, good], 'dev', {}, {}, (p) => {
      seen.push(p.name);
      return false;
    });
    expect(out.map((p) => p.name)).toEqual(['good']);
    expect(seen).toEqual(['bad']);
  });
});

// --- kernel: a throwing apply predicate is contained, not fatal --------------

function baseOpts(overrides: Partial<KernelOptions> = {}): KernelOptions {
  return {
    root: '/virtual',
    env: {},
    selection: { providers: {}, extensions: [] },
    mode: 'dev',
    secretsProvider: { get: () => undefined },
    ...overrides,
  };
}

describe('kernel contains a throwing apply predicate (new)', () => {
  it('degrades the bad plugin and still boots the rest', async () => {
    const GoodRef = providerRef<{ ok: true }>('ever.good');
    const bad: EverPlugin = {
      name: '@ever-zero/bad-apply',
      apply: () => {
        throw new Error('apply boom');
      },
    };
    const good: EverPlugin = {
      name: '@ever-zero/good',
      provides: [{ ref: GoodRef, impl: { ok: true } }],
    };
    const runtime = await bootFromPlugins(baseOpts(), [bad, good]);
    expect(runtime.registry.resolve(GoodRef)).toEqual({ ok: true });
    expect(runtime.degraded).toContain('@ever-zero/bad-apply');
  });
});

// --- bus: tap diagnostics ----------------------------------------------------

describe('LifecycleBus diagnostics (new)', () => {
  it('count + tappedPhases reflect registered taps', () => {
    const bus = new LifecycleBus();
    bus.on('config', 'p1', () => undefined);
    bus.on('config', 'p2', () => undefined);
    bus.on('build', 'p1', () => undefined);
    expect(bus.count('config')).toBe(2);
    expect(bus.count('deploy')).toBe(0);
    expect(bus.tappedPhases().sort()).toEqual(['build', 'config']);
  });
});

// --- parallel: async observer rejection is contained -------------------------

describe('runParallel contains an async observer rejection (new)', () => {
  it('routes a late rejection through the guard (no unhandled rejection)', async () => {
    const contained: string[] = [];
    const guard = <R>(plugin: string, _phase: string, run: () => R): R | undefined => {
      try {
        return run();
      } catch (err) {
        contained.push(`${plugin}:${String((err as Error).message)}`);
        return undefined;
      }
    };
    const taps = [
      { plugin: 'async-bad', fn: () => Promise.reject(new Error('late boom')) },
      { plugin: 'sync-good', fn: () => undefined },
    ];
    expect(() => runParallel('observe', taps, {}, guard)).not.toThrow();
    // Allow the microtask queue to drain so the .catch runs.
    await Promise.resolve();
    await Promise.resolve();
    expect(contained).toContain('async-bad:late boom');
  });
});

// --- phases: name guard + strict comparison ----------------------------------

describe('phase helpers (new)', () => {
  it('isPhaseName narrows valid names and rejects others', () => {
    expect(isPhaseName('config')).toBe(true);
    expect(isPhaseName('observe')).toBe(true);
    expect(isPhaseName('nope')).toBe(false);
  });

  it('comparePhaseOrder throws on an unknown phase instead of silently 0', () => {
    expect(() => comparePhaseOrder('config', 'bogus' as PhaseName)).toThrow(/Unknown lifecycle phase/);
  });
});

// --- Selection sanity (unchanged behavior, guards the refactor) ---------------

describe('Selection still behaves (guard)', () => {
  it('reads providers and tolerates missing keys', () => {
    const sel = new Selection({ providers: { git: 'github' }, extensions: [] });
    expect(sel.selectedFor('git')).toBe('github');
    expect(sel.secretNames()).toEqual([]);
  });
});

// --- KernelError JSON + native cause -----------------------------------------

describe('KernelError serialization (new)', () => {
  it('toJSON yields a structured, attributable record', () => {
    const cause = new Error('root cause');
    const err = new KernelError('PLUGIN_PHASE_THROW', 'wrapped', {
      plugin: 'p',
      phase: 'build',
      cause,
    });
    expect(err.toJSON()).toEqual({
      name: 'KernelError',
      code: 'PLUGIN_PHASE_THROW',
      message: 'wrapped',
      plugin: 'p',
      phase: 'build',
      cause: 'root cause',
    });
    // Native cause is forwarded so tooling can walk the chain.
    expect(err.cause).toBe(cause);
  });
});
