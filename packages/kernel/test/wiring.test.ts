/**
 * Boot WIRING — the orphans the kernel now actually dispatches (re-audit #12).
 *
 * These assert that `boot()` really RUNS the things that were registered-but-
 * never-called:
 *
 *  (a) the first-bail `repo:resolve` / `model:resolve` hook chains are dispatched
 *      via `runFirstBail`, and the winner surfaces on the resolved runtime;
 *  (b) `validateManifest` runs in the LOAD phase — a structurally invalid
 *      manifest degrades the plugin and it is NEVER loaded;
 *  (c) the Standard-Schema `configSchema` check runs in the LOAD phase — a plugin
 *      whose options fail its own schema degrades and is NEVER loaded, while a
 *      plugin whose options pass loads and binds normally.
 *
 * Everything is creds-free: in-memory plugins, an in-test secrets backend, and a
 * single on-disk JSON Schema written under the OS tmp dir (cleaned up after).
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bootFromPlugins,
  createKernel,
  discoveredFromPlugins,
  providerRef,
  type EverPlugin,
  type EverManifest,
  type DiscoveredPlugin,
  type KernelOptions,
  type SecretsProvider,
} from '../src/index.js';

const fakeSecrets: SecretsProvider = { get: () => undefined, has: () => false };

function baseOpts(overrides: Partial<KernelOptions> = {}): KernelOptions {
  return {
    root: '/virtual',
    env: { NODE_ENV: 'test' },
    selection: { providers: {}, extensions: [] },
    mode: 'dev',
    secretsProvider: fakeSecrets,
    ...overrides,
  };
}

/** Hand-build a DiscoveredPlugin so a test can inject an arbitrary manifest. */
function discovered(
  plugin: EverPlugin,
  manifest: EverManifest,
  extra: Partial<DiscoveredPlugin> = {},
): DiscoveredPlugin {
  return { name: plugin.name, manifest, load: async () => plugin, ...extra };
}

// --- (a) repo:resolve / model:resolve are DISPATCHED via runFirstBail ----------

describe('boot dispatches the repo:resolve / model:resolve first-bail hooks (re-audit #12a)', () => {
  it('surfaces the repo binding from the plugin that answers', async () => {
    const seen: unknown[] = [];
    const plugin: EverPlugin = {
      name: '@ever-zero/repo-git',
      hooks: {
        'repo:resolve': (ctx) => {
          seen.push(ctx);
          return { kind: 'git', url: 'file:///repo' };
        },
      },
    };
    const runtime = await bootFromPlugins(baseOpts(), [plugin]);

    expect(runtime.repo).toEqual({
      plugin: '@ever-zero/repo-git',
      binding: { kind: 'git', url: 'file:///repo' },
    });
    expect(runtime.model).toBeUndefined();
    // The hook was really invoked with the kernel's resolve ctx (config+env+mode).
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ mode: 'dev', env: { NODE_ENV: 'test' } });
  });

  it('first/bail: the FIRST plugin to answer wins; later resolvers are not called', async () => {
    const firstFn = vi.fn(() => ({ kind: 'git', who: 'first' }));
    const secondFn = vi.fn(() => ({ kind: 'git', who: 'second' }));
    const first: EverPlugin = { name: '@ever-zero/repo-first', hooks: { 'repo:resolve': firstFn } };
    const second: EverPlugin = { name: '@ever-zero/repo-second', hooks: { 'repo:resolve': secondFn } };

    const runtime = await bootFromPlugins(baseOpts(), [first, second]);

    expect(runtime.repo?.plugin).toBe('@ever-zero/repo-first');
    expect(runtime.repo?.binding).toEqual({ kind: 'git', who: 'first' });
    expect(firstFn).toHaveBeenCalledTimes(1);
    expect(secondFn).not.toHaveBeenCalled(); // bail: later taps never run
  });

  it('a resolver returning null is skipped; the next answering plugin wins', async () => {
    const abstain: EverPlugin = {
      name: '@ever-zero/repo-abstain',
      hooks: { 'repo:resolve': () => null },
    };
    const answer: EverPlugin = {
      name: '@ever-zero/repo-answer',
      hooks: { 'repo:resolve': () => ({ kind: 'git', who: 'answer' }) },
    };
    const runtime = await bootFromPlugins(baseOpts(), [abstain, answer]);
    expect(runtime.repo?.plugin).toBe('@ever-zero/repo-answer');
  });

  it('a THROWING resolver is contained (degraded) and the next plugin still wins', async () => {
    const bad: EverPlugin = {
      name: '@ever-zero/repo-bad',
      hooks: {
        'repo:resolve': () => {
          throw new Error('resolve boom');
        },
      },
    };
    const good: EverPlugin = {
      name: '@ever-zero/repo-good',
      hooks: { 'repo:resolve': () => ({ kind: 'git', who: 'good' }) },
    };
    const runtime = await bootFromPlugins(baseOpts(), [bad, good]);
    expect(runtime.repo?.plugin).toBe('@ever-zero/repo-good');
    expect(runtime.degraded).toContain('@ever-zero/repo-bad');
  });

  it('resolves the model binding independently via model:resolve', async () => {
    const plugin: EverPlugin = {
      name: '@ever-zero/model-offline',
      hooks: {
        'model:resolve': () => ({ provider: 'offline', name: 'agent' }),
      },
    };
    const runtime = await bootFromPlugins(baseOpts(), [plugin]);
    expect(runtime.model).toEqual({
      plugin: '@ever-zero/model-offline',
      binding: { provider: 'offline', name: 'agent' },
    });
    expect(runtime.repo).toBeUndefined();
  });

  it('leaves repo/model undefined when no plugin taps the resolve hooks', async () => {
    const plain: EverPlugin = { name: '@ever-zero/plain' };
    const runtime = await bootFromPlugins(baseOpts(), [plain]);
    expect(runtime.repo).toBeUndefined();
    expect(runtime.model).toBeUndefined();
  });

  it('respects enforce ordering: a pre-enforced resolver wins the first-bail race', async () => {
    const core: EverPlugin = {
      name: '@ever-zero/repo-core',
      hooks: { 'repo:resolve': () => ({ who: 'core' }) },
    };
    const pre: EverPlugin = {
      name: '@ever-zero/repo-pre',
      enforce: 'pre',
      hooks: { 'repo:resolve': () => ({ who: 'pre' }) },
    };
    // Discovery order puts core first, but `pre` sorts ahead → pre wins first/bail.
    const runtime = await bootFromPlugins(baseOpts(), [core, pre]);
    expect(runtime.repo?.plugin).toBe('@ever-zero/repo-pre');
  });
});

// --- (b) validateManifest runs in the LOAD phase -------------------------------

describe('boot validates manifests in the LOAD phase (re-audit #12b)', () => {
  const Ref = providerRef<{ ok: true }>('ever.guarded');

  it('degrades a plugin with a structurally invalid manifest and never loads it', async () => {
    const load = vi.fn(async (): Promise<EverPlugin> => ({
      name: '@ever-zero/bad-manifest',
      provides: [{ ref: Ref, impl: { ok: true } }],
    }));
    // needs.secrets carries a VALUE ("env:..."), not a NAME → validateManifest fails.
    const d: DiscoveredPlugin = {
      name: '@ever-zero/bad-manifest',
      manifest: { name: '@ever-zero/bad-manifest', needs: { secrets: ['env:LEAKED=secret'] } },
      load,
    };
    const kernel = createKernel(baseOpts());
    const runtime = await kernel.boot([d]);

    expect(load).not.toHaveBeenCalled(); // invalid manifest ⇒ module never imported
    expect(runtime.degraded).toContain('@ever-zero/bad-manifest');
    expect(() => runtime.registry.resolve(Ref)).toThrow(); // its provider never bound
  });

  it('degrades a plugin whose package name is not a recognized ever plugin name', async () => {
    const load = vi.fn(async (): Promise<EverPlugin> => ({ name: 'NotAEver Name' }));
    const d: DiscoveredPlugin = {
      name: 'NotAEver Name',
      manifest: { name: 'NotAEver Name' },
      load,
    };
    const runtime = await createKernel(baseOpts()).boot([d]);
    expect(load).not.toHaveBeenCalled();
    expect(runtime.degraded).toContain('NotAEver Name');
  });

  it('loads a plugin whose manifest is well-formed', async () => {
    const good: EverPlugin = {
      name: '@ever-zero/good-manifest',
      provides: [{ ref: Ref, impl: { ok: true } }],
    };
    const d = discovered(good, { name: '@ever-zero/good-manifest', needs: { secrets: ['TOKEN'] } });
    const runtime = await createKernel(baseOpts()).boot([d]);
    expect(runtime.degraded).not.toContain('@ever-zero/good-manifest');
    expect(runtime.registry.resolve(Ref)).toEqual({ ok: true });
  });

  it('loads a PROGRAMMATIC plugin with a valid-npm but non-discovery name (e.g. an example fixture)', async () => {
    // The hello-ever example wires its fixture under `@ever-zero-example/...`, which is a valid npm
    // package name but NOT a node_modules discovery name (`@ever-zero/…` / `ever-plugin-…`). A plugin
    // handed to the kernel programmatically (discoveredFromPlugins) never went through the scan, so
    // the LOAD phase must accept it and bind its providers (regression: this used to be degraded,
    // which broke `pnpm --filter @ever-zero-example/hello-ever start`).
    const fixture: EverPlugin = {
      name: '@ever-zero-example/hello-ever-fixture',
      provides: [{ ref: Ref, impl: { ok: true } }],
    };
    const runtime = await createKernel(baseOpts()).boot(discoveredFromPlugins([fixture]));
    expect(runtime.degraded).toEqual([]);
    expect(runtime.registry.resolve(Ref)).toEqual({ ok: true });
  });
});

// --- (c) the Standard-Schema configSchema check runs in the LOAD phase ----------

describe('boot validates plugin options against configSchema in LOAD (re-audit #12c)', () => {
  const Ref = providerRef<{ ok: true }>('ever.schemad');
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ever-kernel-wiring-'));
    // A real on-disk JSON Schema requiring a non-empty `token` string.
    await writeFile(
      join(dir, 'ever.schema.json'),
      JSON.stringify({
        type: 'object',
        required: ['token'],
        properties: { token: { type: 'string', minLength: 1 } },
      }),
      'utf8',
    );
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function schemad(): { plugin: EverPlugin; d: DiscoveredPlugin } {
    const plugin: EverPlugin = {
      name: '@ever-zero/needs-token',
      provides: [{ ref: Ref, impl: { ok: true } }],
    };
    const manifest: EverManifest = {
      name: '@ever-zero/needs-token',
      configSchema: 'ever.schema.json',
    };
    return { plugin, d: discovered(plugin, manifest, { dir }) };
  }

  it('degrades a plugin whose options violate its configSchema (missing required option)', async () => {
    const { plugin, d } = schemad();
    const load = vi.fn(async () => plugin);
    d.load = load;
    // No pluginOptions provided → options default to {} → missing required `token`.
    const runtime = await createKernel(baseOpts()).boot([d]);

    expect(load).not.toHaveBeenCalled(); // bad options ⇒ never imported
    expect(runtime.degraded).toContain('@ever-zero/needs-token');
    expect(() => runtime.registry.resolve(Ref)).toThrow();
  });

  it('degrades when a provided option is the wrong type for the schema', async () => {
    const { d } = schemad();
    const runtime = await createKernel(
      baseOpts({ pluginOptions: { '@ever-zero/needs-token': { token: 123 } } }),
    ).boot([d]);
    expect(runtime.degraded).toContain('@ever-zero/needs-token');
  });

  it('loads and binds a plugin whose options satisfy its configSchema', async () => {
    const { plugin, d } = schemad();
    const load = vi.fn(async () => plugin);
    d.load = load;
    const runtime = await createKernel(
      baseOpts({ pluginOptions: { '@ever-zero/needs-token': { token: 'abc' } } }),
    ).boot([d]);

    expect(load).toHaveBeenCalledTimes(1); // valid options ⇒ imported + loaded
    expect(runtime.degraded).not.toContain('@ever-zero/needs-token');
    expect(runtime.registry.resolve(Ref)).toEqual({ ok: true });
  });

  it('degrades loudly when the configSchema file is missing (does not silently skip validation)', async () => {
    const plugin: EverPlugin = { name: '@ever-zero/missing-schema' };
    const d = discovered(
      plugin,
      { name: '@ever-zero/missing-schema', configSchema: 'does-not-exist.schema.json' },
      { dir },
    );
    const runtime = await createKernel(baseOpts()).boot([d]);
    expect(runtime.degraded).toContain('@ever-zero/missing-schema');
  });

  it('plugins WITHOUT a configSchema are unaffected (load normally)', async () => {
    const plugin: EverPlugin = {
      name: '@ever-zero/no-schema',
      provides: [{ ref: Ref, impl: { ok: true } }],
    };
    const d = discovered(plugin, { name: '@ever-zero/no-schema' }, { dir });
    const runtime = await createKernel(baseOpts()).boot([d]);
    expect(runtime.degraded).not.toContain('@ever-zero/no-schema');
    expect(runtime.registry.resolve(Ref)).toEqual({ ok: true });
  });
});

// --- regression: discoveredFromPlugins still boots through the new LOAD checks --

describe('discoveredFromPlugins remains valid under the new LOAD validation', () => {
  it('synthetic manifests pass validateManifest and carry no configSchema', async () => {
    const Ref = providerRef<{ host: string }>('ever.git.synthetic');
    const plugin: EverPlugin = {
      name: '@ever-zero/git-synthetic',
      provides: [{ ref: Ref, impl: { host: 'gh' } }],
    };
    const kernel = createKernel(baseOpts());
    const runtime = await kernel.boot(discoveredFromPlugins([plugin]));
    expect(runtime.degraded).toEqual([]);
    expect(runtime.registry.resolve(Ref).host).toBe('gh');
  });
});
