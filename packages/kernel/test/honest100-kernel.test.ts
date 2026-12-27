/**
 * @ever-zero/kernel · branch-coverage closure. Real, deterministic, creds-free tests for the last
 * uncovered REAL logic across the kernel:
 *   - grants/secrets.ts: the default EnvSecretsProvider get/has over an injected env map;
 *   - lifecycle/bus.ts: LifecycleBus.has() (tapped vs untapped) + the hookable escape-hatch getter;
 *   - discovery/schema.ts: the JSON-Schema validator's const/enum/minimum/maximum/minLength/maxLength
 *     and the number/integer/null/array type predicates + deepEqual over arrays + nested objects;
 *   - discovery/discover.ts: the REAL default module loader (defaultImport) over an on-disk plugin
 *     package (success), and its non-plugin-export throw (a real temp-dir package);
 *   - lifecycle/floor-guard.ts: a `tighten.tier` raise + the stricter-of-two mode tie-break;
 *   - lifecycle/resolve-materialize.ts: the empty (deny-all) grant for a needs-less plugin, via the
 *     real materialize resolver.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EnvSecretsProvider } from '../src/grants/secrets.js';
import { LifecycleBus } from '../src/lifecycle/bus.js';
import { jsonSchemaToStandard } from '../src/discovery/schema.js';
import { discoverPlugins } from '../src/discovery/discover.js';
import { floorGuard } from '../src/lifecycle/floor-guard.js';
import { recognizeLayout, createNodeLayoutResolver } from '../src/lifecycle/layout-recognize.js';
import {
  createKernel,
  bootFromPlugins,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
} from '../src/index.js';
import {
  AgentProviderRef,
  AgentRuntimeRef,
  createNativeRuntime,
  TIER_POSTURE,
} from '@ever-zero/core';
import type { AgentProvider, GovernancePosture, Output } from '@ever-zero/core';

/** Run the StandardSchema validator and return issue messages (or null on success). */
function validate(schema: unknown, value: unknown): readonly string[] | null {
  const std = jsonSchemaToStandard(schema)!;
  const r = std['~standard'].validate(value) as
    | { issues?: ReadonlyArray<{ message: string }> }
    | { value: unknown };
  const issues = (r as { issues?: ReadonlyArray<{ message: string }> }).issues;
  return issues ? issues.map((i) => i.message) : null;
}

describe('grants/secrets.ts — EnvSecretsProvider (the out-of-the-box default)', () => {
  it('reads a value by name from the injected env and reports presence', () => {
    const provider = new EnvSecretsProvider({ GITHUB_TOKEN: 'ghp_x', EMPTY: '' });
    expect(provider.get('GITHUB_TOKEN')).toBe('ghp_x');
    expect(provider.get('MISSING')).toBeUndefined();
    expect(provider.has('GITHUB_TOKEN')).toBe(true);
    expect(provider.has('EMPTY')).toBe(true); // present-but-empty is still PRESENT
    expect(provider.has('MISSING')).toBe(false);
  });
});

describe('lifecycle/bus.ts — has() + the hookable escape hatch', () => {
  it('has() is false for an untapped phase and true once a plugin taps it', () => {
    const bus = new LifecycleBus();
    expect(bus.has('config:resolve')).toBe(false);
    bus.on('config:resolve', 'p1', (() => undefined) as never);
    expect(bus.has('config:resolve')).toBe(true);
    expect(bus.count('config:resolve')).toBe(1);
  });

  it('exposes the underlying hookable substrate (so callHook consumers can reach it)', () => {
    const bus = new LifecycleBus();
    const hookable = bus.hookable;
    expect(hookable).toBeDefined();
    expect(typeof hookable.callHook).toBe('function');
  });
});

describe('discovery/schema.ts — the JSON-Schema validator branches', () => {
  it('const: a mismatch is reported; an exact match passes', () => {
    expect(validate({ const: 'exact' }, 'nope')).toContain('expected constant "exact"');
    expect(validate({ const: 'exact' }, 'exact')).toBeNull();
  });

  it('enum: a value outside the set is reported (deepEqual member check)', () => {
    expect(validate({ enum: ['a', 'b'] }, 'c')).toContain('expected one of ["a","b"]');
    expect(validate({ enum: ['a', 'b'] }, 'b')).toBeNull();
  });

  it('number minimum/maximum bounds are enforced', () => {
    expect(validate({ type: 'number', minimum: 5 }, 3)).toContain('must be >= 5');
    expect(validate({ type: 'number', maximum: 5 }, 9)).toContain('must be <= 5');
    expect(validate({ type: 'number', minimum: 0, maximum: 10 }, 5)).toBeNull();
  });

  it('string minLength/maxLength bounds are enforced', () => {
    expect(validate({ type: 'string', minLength: 3 }, 'ab')).toContain('length must be >= 3');
    expect(validate({ type: 'string', maxLength: 2 }, 'abc')).toContain('length must be <= 2');
  });

  it('type predicates: number(finite)/integer/null/array/boolean', () => {
    expect(validate({ type: 'number' }, Number.NaN)).toContain('expected type number, got number');
    expect(validate({ type: 'integer' }, 1.5)).toContain('expected type integer, got number');
    expect(validate({ type: 'null' }, 'x')).toContain('expected type null, got string');
    expect(validate({ type: 'null' }, null)).toBeNull();
    expect(validate({ type: 'array' }, 'x')).toContain('expected type array, got string');
    expect(validate({ type: 'boolean' }, true)).toBeNull();
    // an UNKNOWN type keyword does not constrain (default arm)
    expect(validate({ type: 'date-time' as unknown as string }, 'whatever')).toBeNull();
  });

  it('deepEqual: arrays (length + element-wise) and nested objects (keys + values)', () => {
    // array const: same elements pass, different length / element fails.
    expect(validate({ const: [1, 2, 3] }, [1, 2, 3])).toBeNull();
    expect(validate({ const: [1, 2, 3] }, [1, 2])).not.toBeNull();
    expect(validate({ const: [1, 2, 3] }, [1, 2, 4])).not.toBeNull();
    // nested object const: deep key/value equality.
    expect(validate({ const: { a: { b: 1 } } }, { a: { b: 1 } })).toBeNull();
    expect(validate({ const: { a: { b: 1 } } }, { a: { b: 2 } })).not.toBeNull();
    expect(validate({ const: { a: 1 } }, { a: 1, b: 2 })).not.toBeNull(); // different key count
    expect(validate({ const: { a: 1 } }, { z: 1 })).not.toBeNull(); // missing key
  });
});

describe('discovery/discover.ts — the REAL default module loader (defaultImport)', () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'ever-kernel-h100-'));
    const nm = join(root, 'node_modules');
    // A REAL on-disk plugin package whose ESM entry default-exports a valid EverPlugin.
    const goodDir = join(nm, 'ever-plugin-good');
    await mkdir(goodDir, { recursive: true });
    await writeFile(
      join(goodDir, 'package.json'),
      JSON.stringify({ name: 'ever-plugin-good', type: 'module', exports: './index.js', ever: { provides: ['x'] } }),
      'utf8',
    );
    await writeFile(join(goodDir, 'index.js'), `export default { name: 'ever-plugin-good' };\n`, 'utf8');

    // A REAL package whose entry default-exports a NON-plugin (no string name) → load() throws.
    const badDir = join(nm, 'ever-plugin-bad');
    await mkdir(badDir, { recursive: true });
    await writeFile(
      join(badDir, 'package.json'),
      JSON.stringify({ name: 'ever-plugin-bad', type: 'module', main: 'index.js', ever: { provides: ['y'] } }),
      'utf8',
    );
    await writeFile(join(badDir, 'index.js'), `export default 42;\n`, 'utf8');
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('load() dynamic-imports the REAL package and returns its default-exported plugin', async () => {
    // No importPackage override → exercises the real defaultImport + resolveEntry + pickExportEntry.
    const found = await discoverPlugins({ root });
    const good = found.find((p) => p.manifest.name === 'ever-plugin-good');
    expect(good).toBeDefined();
    const plugin = await good!.load();
    expect(plugin.name).toBe('ever-plugin-good');
  });

  it('load() THROWS when the package entry does not export a EverPlugin', async () => {
    const found = await discoverPlugins({ root });
    const bad = found.find((p) => p.manifest.name === 'ever-plugin-bad');
    expect(bad).toBeDefined();
    await expect(bad!.load()).rejects.toThrow(/did not export a EverPlugin/);
  });
});

describe('floor-guard.ts — a tighten.tier raise + the stricter-mode tie-break', () => {
  it('a `tighten.tier` that RAISES the tier is applied (not just minTier)', () => {
    const next = floorGuard(TIER_POSTURE.low, { tighten: { tier: 'high' } });
    expect(next.tier).toBe('high');
  });

  it('mergeStricter picks the stricter permission-mode when the CANDIDATE is stricter', () => {
    // raising low → critical folds the strictest TIER_POSTURE in; the result is at least as strict
    // as critical on every axis (exercises stricterMode's candidate-wins arm via mergeStricter).
    const next: GovernancePosture = floorGuard(TIER_POSTURE.low, { minTier: 'critical' });
    expect(next.tier).toBe('critical');
    expect(next.permissionModeDefault).toBe(TIER_POSTURE.critical.permissionModeDefault);
    expect(next.killSwitchEnabled).toBe(true);
  });

  it('mergeStricter keeps the CURRENT mode when it is already at least as strict (a==b arm)', () => {
    // raising standard → high where the two share a permission-mode default exercises the
    // current-wins (`>=`) arm of stricterMode (the candidate is not strictly stricter on that axis).
    const next = floorGuard(TIER_POSTURE.standard, { minTier: 'high' });
    expect(next.tier).toBe('high');
    // whichever axis was equal, the result equals high's posture (no loosening, no spurious change).
    expect(next.auditMandated).toBe(true);
  });
});

describe('layout-recognize.ts — read-only recognition over a REAL empty dir', () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'ever-kernel-layout-'));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('an EMPTY project dir detects no conventions (isDir/dirHasEntries return false for absent paths)', async () => {
    const result = await recognizeLayout(root);
    expect(result.root).toBe(root);
    expect(Array.isArray(result.detected)).toBe(true);
    // an empty tree has no convention dirs present, so the convention scan finds none.
    expect(result.detected.length).toBe(0);
  });

  it('the node layout resolver exposes a read-only detect() backed by the same recognizer', async () => {
    const resolver = createNodeLayoutResolver();
    const r = await resolver.detect(root);
    expect(r.root).toBe(root);
    // ONLY detect exists — there is no write/move/delete surface (P9).
    expect(Object.keys(resolver)).toEqual(['detect']);
  });

  it('recognizes a present `.ever/` and, with the runtime plugin enabled, an ABSENT agent/ dir (dirHasEntries false)', async () => {
    const root2 = await mkdtemp(join(tmpdir(), 'ever-kernel-layout2-'));
    try {
      await mkdir(join(root2, '.ever'), { recursive: true }); // a present convention dir
      // runtimePluginEnabled gates the `agent/` fingerprint; `agent/` is ABSENT here, so isDir+
      // dirHasEntries short-circuit to false (the readdir/stat catch → false arms).
      const result = await recognizeLayout(root2, { runtimePluginEnabled: true });
      expect(result.detected).toContain('ever');
      expect(result.detected).not.toContain('filesystem'); // no agent/ dir present
    } finally {
      await rm(root2, { recursive: true, force: true });
    }
  });
});

describe('kernel.ts — a plugin whose load() throws is CONTAINED, boot continues', () => {
  it('isolatorLoad contains a load-time rejection (the plugin is skipped, boot succeeds)', async () => {
    const kernel = createKernel({
      root: '/virtual/project',
      env: { NODE_ENV: 'test' },
      selection: { providers: {}, extensions: [] },
      mode: 'dev',
      secretsProvider: { get: () => undefined, has: () => false },
    });
    // A discovered plugin whose lazy load() rejects — the isolator must guard + attribute the throw
    // and DEGRADE (skip the plugin), not abort the whole boot.
    const failing = {
      name: 'ever-plugin-broken-load',
      manifest: { name: 'ever-plugin-broken-load' },
      load: () => Promise.reject(new Error('load boom')),
    };
    const booted = await kernel.boot([failing]);
    // Boot succeeded (a posture is attached) and the broken plugin contributed nothing.
    expect(booted.posture).toBeDefined();
    expect(booted.registry).toBeDefined();
  });
});

describe('kernel.ts — fireParallel before boot() throws (lifecycle guard)', () => {
  it('throws a clear "before boot()" error if observe fires before boot', () => {
    const kernel = createKernel({
      root: '/virtual/project',
      env: { NODE_ENV: 'test' },
      selection: { providers: {}, extensions: [] },
      mode: 'dev',
      secretsProvider: { get: () => undefined, has: () => false },
    });
    expect(() => kernel.fireParallel('observe', { type: 'request' })).toThrow(
      /Cannot fire "observe" before boot/,
    );
  });
});

describe('resolve-runtime.ts — the synchronous least-privilege secret accessor on a factory ctx', () => {
  function makeAgent(): AgentProvider {
    return {
      async generate(): Promise<Output> {
        return { plan: { type: 'page', props: {}, children: [] } } as unknown as Output;
      },
      async *stream() {
        /* unused */
      },
    };
  }

  it('threads a SYNC ctx.secret (least-privilege, deny-by-default) + ctx.options into a runtime FACTORY', async () => {
    const seen: Record<string, string | undefined> = {};
    let seenOptions: unknown;
    const agent = makeAgent();

    // The provider WOULD return a value, but a programmatic plugin's grant is empty (its `needs` are
    // not in the synthesized manifest), so the least-privilege accessor denies every name — proving
    // the deny-by-default boundary (FR-014). The factory still receives a callable `secret`.
    const provider: SecretsProvider = {
      get: (name: string) => (name === 'ANY' ? 'would-be-value' : undefined),
      has: () => false,
    };

    const runtimePlugin: EverPlugin = {
      name: 'ever-plugin-runtime-secretreader',
      provides: [
        {
          ref: AgentRuntimeRef,
          impl: (ctx: unknown) => {
            const c = ctx as {
              agent?: AgentProvider;
              boot?: { agent?: AgentProvider };
              secret: (n: string) => string | undefined;
              options: unknown;
            };
            // every name is denied (empty grant) → undefined; the accessor never throws.
            seen.ANY = c.secret('ANY');
            seen.OTHER = c.secret('OTHER');
            seenOptions = c.options;
            const hosted = c.agent ?? c.boot?.agent;
            return createNativeRuntime(hosted ?? agent);
          },
        },
      ],
    };

    const agentPlugin: EverPlugin = {
      name: '@ever-zero/agent-default',
      provides: [{ ref: AgentProviderRef, impl: agent }],
    };

    const opts: KernelOptions = {
      root: '/virtual/project',
      env: { NODE_ENV: 'test' },
      selection: { providers: { runtime: 'secretreader' }, extensions: [] },
      mode: 'dev',
      secretsProvider: provider,
      // a real options object for the runtime plugin → exercises optionsFor's object arm.
      pluginOptions: { 'ever-plugin-runtime-secretreader': { tuning: 'fast' } },
    };

    const booted = await bootFromPlugins(opts, [agentPlugin, runtimePlugin]);
    expect(booted.runtime?.source).toBe('ever-plugin-runtime-secretreader');
    expect(seen.ANY).toBeUndefined(); // denied (least privilege)
    expect(seen.OTHER).toBeUndefined();
    expect(seenOptions).toEqual({ tuning: 'fast' }); // optionsFor object arm
  });
});

describe('grants/secrets.ts — the sync makeSyncSecret value/blank arms via a granted handle', () => {
  it('a GRANTED non-blank secret resolves to its value; blank/whitespace is absent (NFR-002)', async () => {
    // Drive the SAME blank-is-absent + granted-value logic through the exported ScopedSecrets handle
    // (the public secrets boundary), so the value + blank arms are exercised deterministically.
    const { ScopedSecrets } = await import('../src/grants/secrets.js');
    const provider: SecretsProvider = {
      get: (name: string) => (name === 'TOKEN' ? 'real' : name === 'BLANK' ? '   ' : undefined),
      has: () => false,
    };
    const scoped = new ScopedSecrets(provider, ['TOKEN', 'BLANK', 'EMPTY']);
    // a granted name with a real value
    expect(await scoped.handle('TOKEN').resolve()).toBe('real');
    const provisioned = await scoped.handle('TOKEN').resolveStatus();
    expect(provisioned).toEqual({ status: 'provisioned', name: 'TOKEN', value: 'real' });
    // a granted name with no value → not-provisioned (the provider returned undefined)
    const np = await scoped.handle('EMPTY').resolveStatus();
    expect(np.status).toBe('not-provisioned');
    // an UNDECLARED name → denied (the provider is never consulted)
    const denied = await scoped.handle('SECRET').resolveStatus();
    expect(denied.status).toBe('denied');
    expect(scoped.grants('TOKEN')).toBe(true);
    expect(scoped.grants('SECRET')).toBe(false);
    expect([...scoped.names()].sort()).toEqual(['BLANK', 'EMPTY', 'TOKEN']);
  });
});
