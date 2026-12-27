/**
 * Audited correctness/typing/test-depth polish (re-audit #9/#16).
 *
 * Three concerns the prior suites left thin or implicit:
 *
 *  (a) Secrets-by-name TYPED not-provisioned signal — a declared-but-absent
 *      secret must be distinguishable from an undeclared (denied) one and from a
 *      present value, instead of all three collapsing to `undefined`
 *      (secrets.ts, FR-014/FR-015).
 *  (b) Keyed-contribution collision policy — `contributeKeyed` with the safe
 *      `'error'` default (explicit-key-required) and the opt-in `'last-wins'`
 *      that records a warning, never a silent shadow (registry.ts, §32/§33).
 *  (c) The prototype-pollution defense (`deepMerge`/`runConfigWaterfall`) and
 *      nested conditional-export resolution exercised end-to-end against a real
 *      on-disk ESM package (waterfall.ts ~:55, discover.ts).
 *
 * Filesystem writes are confined to the OS tmp dir and cleaned up. No creds, no
 * network — local fs + Node only.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ScopedSecrets,
  isProvisioned,
  type SecretResolution,
  type SecretsProvider,
  Registry,
  extensionPoint,
  KernelError,
  isKernelError,
  deepMerge,
  runConfigWaterfall,
  discoverPlugins,
  type ConfigTapFn,
  type Tap,
} from '../src/index.js';

// =============================================================================
// (a) Secrets-by-name TYPED not-provisioned signal (secrets.ts, FR-014/FR-015)
// =============================================================================

/** A fake secrets backend — no process.env, no IO. */
function fakeSecrets(values: Record<string, string>): SecretsProvider {
  return {
    get: vi.fn((name: string) => values[name]),
    has: (name: string) => name in values,
  };
}

describe('ScopedSecrets.resolveStatus — typed not-provisioned signal (FR-015)', () => {
  it('distinguishes provisioned / not-provisioned / denied (the three states)', async () => {
    const provider = fakeSecrets({ GRANTED_PRESENT: 's3cr3t' });
    // GRANTED_ABSENT is in the grant but the provider has no value for it.
    const scoped = new ScopedSecrets(provider, ['GRANTED_PRESENT', 'GRANTED_ABSENT']);

    const present = await scoped.handle('GRANTED_PRESENT').resolveStatus();
    expect(present).toEqual<SecretResolution>({
      status: 'provisioned',
      name: 'GRANTED_PRESENT',
      value: 's3cr3t',
    });

    const absent = await scoped.handle('GRANTED_ABSENT').resolveStatus();
    expect(absent).toEqual<SecretResolution>({ status: 'not-provisioned', name: 'GRANTED_ABSENT' });

    const denied = await scoped.handle('UNDECLARED').resolveStatus();
    expect(denied).toEqual<SecretResolution>({ status: 'denied', name: 'UNDECLARED' });
  });

  it('never consults the provider for a denied name (least privilege)', async () => {
    const provider = fakeSecrets({ SECRET: 'value' });
    const scoped = new ScopedSecrets(provider, ['SECRET']);

    await scoped.handle('OTHER').resolveStatus();
    expect(provider.get).not.toHaveBeenCalledWith('OTHER');
    // ...but it IS consulted for a granted name (to learn present vs absent).
    await scoped.handle('SECRET').resolveStatus();
    expect(provider.get).toHaveBeenCalledWith('SECRET');
  });

  it('not-provisioned and denied both collapse to undefined via resolve() (back-compat)', async () => {
    const scoped = new ScopedSecrets(fakeSecrets({ A: '1' }), ['A', 'B']);
    // resolve() keeps its historical signature — value or undefined...
    await expect(scoped.handle('A').resolve()).resolves.toBe('1');
    await expect(scoped.handle('B').resolve()).resolves.toBeUndefined(); // granted, absent
    await expect(scoped.handle('Z').resolve()).resolves.toBeUndefined(); // undeclared
    // ...while resolveStatus() is what actually tells the two undefineds apart.
    expect((await scoped.handle('B').resolveStatus()).status).toBe('not-provisioned');
    expect((await scoped.handle('Z').resolveStatus()).status).toBe('denied');
  });

  it('isProvisioned narrows to the value-bearing variant', async () => {
    const scoped = new ScopedSecrets(fakeSecrets({ TOK: 'v' }), ['TOK', 'MISSING']);
    const ok = await scoped.handle('TOK').resolveStatus();
    const missing = await scoped.handle('MISSING').resolveStatus();
    expect(isProvisioned(ok)).toBe(true);
    expect(isProvisioned(missing)).toBe(false);
    if (isProvisioned(ok)) {
      // type-narrowed: `.value` is a string here, no cast needed.
      expect(ok.value.toUpperCase()).toBe('V');
    }
  });

  it('tolerates an async provider (resolveStatus awaits a Promise get())', async () => {
    const provider: SecretsProvider = {
      get: async (name) => (name === 'ASYNC' ? 'late' : undefined),
    };
    const scoped = new ScopedSecrets(provider, ['ASYNC', 'ASYNC_MISSING']);
    expect(await scoped.handle('ASYNC').resolveStatus()).toEqual({
      status: 'provisioned',
      name: 'ASYNC',
      value: 'late',
    });
    expect((await scoped.handle('ASYNC_MISSING').resolveStatus()).status).toBe('not-provisioned');
  });
});

// =============================================================================
// (b) Keyed-contribution collision policy (registry.ts, §32/§33)
// =============================================================================

describe('Registry.contributeKeyed — collision policy (governance decision)', () => {
  interface Route {
    path: string;
    handler: string;
  }
  const keyOf = (r: Route): string => r.path;

  it("DEFAULT policy 'error' throws TOKEN_REDECLARED on a duplicate key, attributed", () => {
    const point = extensionPoint<Route>('ever.routes');
    const reg = new Registry();
    reg.contributeKeyed(point, { path: '/graphql', handler: 'a' }, keyOf, { plugin: 'plugin-a' });

    try {
      reg.contributeKeyed(point, { path: '/graphql', handler: 'b' }, keyOf, { plugin: 'plugin-b' });
      expect.unreachable('duplicate key under the default policy must throw');
    } catch (err) {
      expect(isKernelError(err)).toBe(true);
      expect((err as KernelError).code).toBe('TOKEN_REDECLARED');
      expect((err as KernelError).plugin).toBe('plugin-b');
      // the token id pinpoints the point AND the colliding key
      expect((err as KernelError).token).toBe('ever.routes#/graphql');
    }
    // the first contribution survives the rejected second one
    expect(reg.contributions(point)).toEqual([{ path: '/graphql', handler: 'a' }]);
  });

  it('distinct keys accumulate normally under the default policy', () => {
    const point = extensionPoint<Route>('ever.routes');
    const reg = new Registry();
    reg.contributeKeyed(point, { path: '/a', handler: 'h1' }, keyOf);
    reg.contributeKeyed(point, { path: '/b', handler: 'h2' }, keyOf);
    expect(reg.contributions(point)).toEqual([
      { path: '/a', handler: 'h1' },
      { path: '/b', handler: 'h2' },
    ]);
    expect(reg.keyedCollisions()).toEqual([]);
  });

  it("'last-wins' replaces in place and records a non-silent collision warning", () => {
    const point = extensionPoint<Route>('ever.routes');
    const reg = new Registry();
    reg.contributeKeyed(point, { path: '/x', handler: 'first' }, keyOf, {
      policy: 'last-wins',
      plugin: 'plugin-a',
    });
    reg.contributeKeyed(point, { path: '/keep', handler: 'untouched' }, keyOf, {
      policy: 'last-wins',
    });
    reg.contributeKeyed(point, { path: '/x', handler: 'second' }, keyOf, {
      policy: 'last-wins',
      plugin: 'plugin-b',
    });

    // the winner replaced the loser IN PLACE — registration order is preserved,
    // /keep stays after the (now-overridden) /x slot, no duplicate /x appended.
    expect(reg.contributions(point)).toEqual([
      { path: '/x', handler: 'second' },
      { path: '/keep', handler: 'untouched' },
    ]);

    const collisions = reg.keyedCollisions();
    expect(collisions).toHaveLength(1);
    expect(collisions[0]).toEqual({
      point: 'ever.routes',
      key: '/x',
      kept: { path: '/x', handler: 'second' },
      displaced: { path: '/x', handler: 'first' },
      plugin: 'plugin-b',
    });
  });

  it('keyed items remain visible to the plain contributions() reader (shared store)', () => {
    const point = extensionPoint<Route>('ever.routes');
    const reg = new Registry();
    // mix keyed and unkeyed against the same point
    reg.contribute(point, { path: '/plain', handler: 'p' });
    reg.contributeKeyed(point, { path: '/keyed', handler: 'k' }, keyOf);
    expect(reg.contributions(point)).toEqual([
      { path: '/plain', handler: 'p' },
      { path: '/keyed', handler: 'k' },
    ]);
  });

  it('keys are per-point: the same key on two different points does not collide', () => {
    const routes = extensionPoint<Route>('ever.routes');
    const commands = extensionPoint<Route>('ever.commands');
    const reg = new Registry();
    // same key '/shared' on two distinct points — both accepted under 'error'
    expect(() => {
      reg.contributeKeyed(routes, { path: '/shared', handler: 'r' }, keyOf);
      reg.contributeKeyed(commands, { path: '/shared', handler: 'c' }, keyOf);
    }).not.toThrow();
    expect(reg.contributions(routes)).toHaveLength(1);
    expect(reg.contributions(commands)).toHaveLength(1);
  });
});

// =============================================================================
// (c1) Prototype-pollution defense (waterfall.ts ~:55)
// =============================================================================

describe('deepMerge prototype-pollution defense (waterfall.ts)', () => {
  /** Restore the prototype after each assertion so a leak can't bleed across tests. */
  afterAll(() => {
    delete (Object.prototype as Record<string, unknown>).polluted;
    delete (Object.prototype as Record<string, unknown>).deep;
  });

  it('drops every FORBIDDEN key (__proto__, constructor, prototype) at the top level', () => {
    // JSON.parse produces a real OWN "__proto__" key (a literal would set the proto).
    const proto = JSON.parse('{"__proto__": {"polluted": "yes"}}') as Record<string, unknown>;
    const ctor = JSON.parse('{"constructor": {"polluted": "yes"}}') as Record<string, unknown>;
    const protoKey = JSON.parse('{"prototype": {"polluted": "yes"}}') as Record<string, unknown>;

    const out1 = deepMerge<Record<string, unknown>>({}, proto);
    const out2 = deepMerge<Record<string, unknown>>({}, ctor);
    const out3 = deepMerge<Record<string, unknown>>({}, protoKey);

    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(out1, '__proto__')).toBe(false);
    // constructor/prototype are simply not copied onto the output
    expect(Object.prototype.hasOwnProperty.call(out2, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(out3, 'prototype')).toBe(false);
  });

  it('blocks a NESTED __proto__ payload reached through a recursive merge', () => {
    // attacker hides the polluting key one level down: { nested: { __proto__: { deep } } }
    const payload = JSON.parse('{"nested": {"__proto__": {"deep": "leak"}}}') as Record<
      string,
      unknown
    >;
    const out = deepMerge<Record<string, unknown>>({ nested: { keep: 1 } }, payload);

    // Object.prototype was NOT polluted by the nested key...
    expect(({} as Record<string, unknown>).deep).toBeUndefined();
    expect(({}).constructor).toBe(Object);
    // ...and the legitimate sibling data still merged through.
    expect(out).toEqual({ nested: { keep: 1 } });
  });

  it('does not let a polluting key tunnel through runConfigWaterfall (the real entry)', () => {
    const t = (plugin: string, fn: ConfigTapFn): Tap<ConfigTapFn> => ({ plugin, fn });
    const taps = [
      t('honest', () => ({ render: { theme: 'dark' } })),
      // a malicious plugin returns a parsed payload carrying __proto__
      t('evil', () => JSON.parse('{"__proto__": {"polluted": "yes"}}') as Record<string, unknown>),
      t('after', () => ({ render: { budget: 5 } })),
    ];
    const out = runConfigWaterfall(taps, {}, { NODE_ENV: 'test' });

    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    // honest config from siblings is unaffected by the contained attack
    expect(out).toEqual({ render: { theme: 'dark', budget: 5 } });
  });

  it('a literal {__proto__:…} is harmless because the merge copies OWN keys only', () => {
    // A literal sets the object's prototype rather than an own key, so the merge
    // never sees it — assert the output is a clean plain object regardless.
    const out = deepMerge<Record<string, unknown>>({ a: 1 }, { __proto__: { polluted: 'x' } } as Record<
      string,
      unknown
    >);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(out).toEqual({ a: 1 });
  });
});

// =============================================================================
// (c2) Nested conditional-export resolution (discover.ts) — real on-disk import
// =============================================================================

describe('discovery resolves NESTED conditional exports against a real package', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'ever-kernel-exports-'));
    const pkgDir = join(root, 'node_modules', 'ever-plugin-nested');
    await mkdir(join(pkgDir, 'esm'), { recursive: true });

    // The real entry the deeply-nested condition map must resolve to.
    await writeFile(
      join(pkgDir, 'esm', 'entry.mjs'),
      "export default { name: 'ever-plugin-nested', marker: 'nested-entry' };\n",
      'utf8',
    );
    // A decoy entry that a single-level (non-recursive) scan might wrongly pick.
    await writeFile(join(pkgDir, 'main.cjs'), "module.exports = { name: 'WRONG' };\n", 'utf8');

    await writeFile(
      join(pkgDir, 'package.json'),
      JSON.stringify({
        name: 'ever-plugin-nested',
        type: 'module',
        // exports."." nests node -> import two levels deep (no sibling string
        // condition), so resolution MUST recurse to find the entry; `main` is a
        // decoy the resolver would only reach if the nested scan returned undefined.
        exports: { '.': { node: { import: './esm/entry.mjs' } } },
        main: './main.cjs',
        ever: { provides: ['ever.nested.provider'] },
      }),
      'utf8',
    );
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('load() imports the entry the nested node>import condition resolves to', async () => {
    // No importPackage override → exercises the REAL defaultImport → resolveEntry
    // → pickExportEntry → resolveConditions chain on disk.
    const found = await discoverPlugins({ root });
    const plugin = found.find((f) => f.name === 'ever-plugin-nested');
    expect(plugin).toBeDefined();
    expect(plugin!.manifest.provides).toEqual(['ever.nested.provider']);

    const loaded = (await plugin!.load()) as { name: string; marker?: string };
    expect(loaded.name).toBe('ever-plugin-nested');
    // proves the nested condition (not the decoy `main`) was resolved + imported
    expect(loaded.marker).toBe('nested-entry');
  });
});
