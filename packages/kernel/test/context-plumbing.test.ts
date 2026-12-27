/**
 * Context plumbing — the two seams the kernel now hands plugins REAL objects on
 * (re-audit #5/#7, T042):
 *
 *  (A) render:setup / server:setup taps fire with a POPULATED SetupCtx / Server —
 *      the bound `registry` (resolved providers + accumulated contributions), the
 *      merged config/env/mode, and the resolved repo/model bindings — NOT the
 *      empty `{}` they used to receive. `server:setup` additionally gets a real
 *      `mounts` sink it can register handlers against.
 *
 *  (B) a typed boot context `{ fs, http, dir }` reaches a provider factory via
 *      `ctx.boot` when the host supplies `KernelOptions.boot`, and is `undefined`
 *      on a creds-free boot — so a plugin (e.g. @ever-zero/git-generic) can build its
 *      default backend at load.
 *
 * Everything is creds-free: in-memory plugins, an in-test secrets backend, fake
 * fs/http objects. No network, no real git, no filesystem writes.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  bootFromPlugins,
  providerRef,
  extensionPoint,
  type BootContext,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
  type SetupCtx,
  type Server,
} from '../src/index.js';

const fakeSecrets: SecretsProvider = { get: () => undefined, has: () => false };

function baseOpts(overrides: Partial<KernelOptions> = {}): KernelOptions {
  return {
    root: '/virtual/project',
    env: { NODE_ENV: 'test' },
    selection: { providers: {}, extensions: [] },
    mode: 'dev',
    secretsProvider: fakeSecrets,
    ...overrides,
  };
}

// --- (A) render:setup / server:setup receive a populated SetupCtx / Server -------

describe('render:setup / server:setup are handed a populated SetupCtx / Server (T042)', () => {
  const GitRef = providerRef<{ host: string }>('ever.git.provider');
  const RoutePoint = extensionPoint<string>('ever.protocol');

  it('render:setup ctx exposes the resolved registry, config, env, mode (not {})', async () => {
    let seen: SetupCtx | undefined;
    const provider: EverPlugin = {
      name: '@ever-zero/git',
      provides: [{ ref: GitRef, impl: { host: 'github.com' } }],
      register(reg) {
        reg.get(RoutePoint).add('/users');
      },
    };
    const setup: EverPlugin = {
      name: '@ever-zero/setup',
      hooks: {
        config: () => ({ render: { budget: 100 } }),
        'render:setup': (ctx) => {
          seen = ctx;
        },
      },
    };

    const runtime = await bootFromPlugins(baseOpts(), [provider, setup]);

    expect(seen).toBeDefined();
    // The ctx is NOT empty — it carries the real merged config/env/mode.
    expect(seen).not.toEqual({});
    expect(seen?.config).toEqual({ render: { budget: 100 } });
    expect(seen?.env).toEqual({ NODE_ENV: 'test' });
    expect(seen?.mode).toBe('dev');

    // The registry the ctx exposes is the SAME resolved registry the boot returned:
    // its bound providers resolve and its accumulated contributions are present.
    const reg = seen?.registry as typeof runtime.registry;
    expect(reg).toBe(runtime.registry);
    expect(reg.resolve(GitRef).host).toBe('github.com');
    expect([...reg.contributions(RoutePoint)]).toEqual(['/users']);
  });

  it('render:setup ctx carries the resolved repo + model bindings when a plugin answers', async () => {
    let seen: SetupCtx | undefined;
    const plugin: EverPlugin = {
      name: '@ever-zero/resolver',
      hooks: {
        'repo:resolve': () => ({ kind: 'git', url: 'file:///repo' }),
        'model:resolve': () => ({ provider: 'offline', name: 'agent' }),
        'render:setup': (ctx) => {
          seen = ctx;
        },
      },
    };
    await bootFromPlugins(baseOpts(), [plugin]);

    expect(seen?.repo).toEqual({
      plugin: '@ever-zero/resolver',
      binding: { kind: 'git', url: 'file:///repo' },
    });
    expect(seen?.model).toEqual({
      plugin: '@ever-zero/resolver',
      binding: { provider: 'offline', name: 'agent' },
    });
  });

  it('repo/model are omitted from the setup ctx when no plugin taps the resolve hooks', async () => {
    let seen: SetupCtx | undefined;
    const plugin: EverPlugin = {
      name: '@ever-zero/plain',
      hooks: { 'render:setup': (ctx) => { seen = ctx; } },
    };
    await bootFromPlugins(baseOpts(), [plugin]);
    expect(seen?.repo).toBeUndefined();
    expect(seen?.model).toBeUndefined();
  });

  it('server:setup receives a Server extending the setup ctx PLUS a real mounts sink', async () => {
    let server: Server | undefined;
    const provider: EverPlugin = {
      name: '@ever-zero/git',
      provides: [{ ref: GitRef, impl: { host: 'github.com' } }],
    };
    const handler = () => 'ok';
    const srv: EverPlugin = {
      name: '@ever-zero/server',
      hooks: {
        'server:setup': (s) => {
          server = s;
          // The mounts sink is real (an array) — a server-phase plugin registers here.
          s.mounts.push({ path: '/health', handler });
        },
      },
    };

    const runtime = await bootFromPlugins(baseOpts(), [provider, srv]);

    expect(server).toBeDefined();
    expect(server?.registry).toBe(runtime.registry);
    expect(server?.config).toEqual({});
    expect(Array.isArray(server?.mounts)).toBe(true);
    // The handler the plugin pushed survived (the sink is the real object, not {}).
    expect(server?.mounts).toEqual([{ path: '/health', handler }]);
    // Resolving through the server ctx's registry yields the bound provider.
    const reg = server?.registry as typeof runtime.registry;
    expect(reg.resolve(GitRef).host).toBe('github.com');
  });

  it('render:setup runs BEFORE server:setup, both after register/resolve (phase order)', async () => {
    const order: string[] = [];
    const plugin: EverPlugin = {
      name: '@ever-zero/ordered',
      provides: [{ ref: GitRef, impl: { host: 'gh' } }],
      register() {
        order.push('register');
      },
      hooks: {
        'render:setup': () => {
          order.push('render:setup');
        },
        'server:setup': () => {
          order.push('server:setup');
        },
      },
    };
    await bootFromPlugins(baseOpts(), [plugin]);
    expect(order).toEqual(['register', 'render:setup', 'server:setup']);
  });

  it('a setup tap that throws is contained (degraded), not fatal', async () => {
    const bad: EverPlugin = {
      name: '@ever-zero/bad-setup',
      hooks: {
        'render:setup': () => {
          throw new Error('setup boom');
        },
      },
    };
    const good: EverPlugin = {
      name: '@ever-zero/good',
      provides: [{ ref: GitRef, impl: { host: 'gh' } }],
    };
    const runtime = await bootFromPlugins(baseOpts(), [bad, good]);
    expect(runtime.degraded).toContain('@ever-zero/bad-setup');
    expect(runtime.registry.resolve(GitRef).host).toBe('gh');
  });
});

// --- (B) the typed boot context { fs, http, dir } reaches a provider factory -----

describe('PluginContext.boot threads the host { fs, http, dir } substrate (FR-002)', () => {
  const ProbeRef = providerRef<{ boot: BootContext | undefined }>('ever.boot.probe');

  function probe(capture: (boot: BootContext | undefined) => void): EverPlugin {
    return {
      name: '@ever-zero/boot-probe',
      provides: [
        {
          ref: ProbeRef,
          impl: (ctx) => {
            capture(ctx.boot);
            return { boot: ctx.boot };
          },
        },
      ],
    };
  }

  it('hands the supplied boot context to a provider factory as ctx.boot', async () => {
    const fs = { promises: { readFile: vi.fn() } };
    const http = { request: vi.fn() };
    const boot: BootContext = { dir: '/work/repo', fs, http };

    let captured: BootContext | undefined;
    const runtime = await bootFromPlugins(baseOpts({ boot }), [probe((b) => (captured = b))]);
    runtime.registry.resolve(ProbeRef);

    expect(captured).toBeDefined();
    expect(captured?.dir).toBe('/work/repo');
    // The SAME fs/http objects the host injected are threaded through by reference.
    expect(captured?.fs).toBe(fs);
    expect(captured?.http).toBe(http);
  });

  it('ctx.boot is undefined on a creds-free boot (no host substrate supplied)', async () => {
    let captured: BootContext | undefined = { dir: 'sentinel', fs: 1, http: 2 };
    const runtime = await bootFromPlugins(baseOpts(), [probe((b) => (captured = b))]);
    runtime.registry.resolve(ProbeRef);
    expect(captured).toBeUndefined();
  });

  it('also reaches a plugin hook (config sees the same ctx is not the path — provider factory is)', async () => {
    // The boot substrate is threaded onto the provider-factory context; assert a
    // second provider in the same boot sees it too (per-plugin context carries it).
    const boot: BootContext = { dir: '/d', fs: { a: 1 }, http: { b: 2 } };
    const seen: Array<BootContext | undefined> = [];
    const Ref2 = providerRef<{ ok: true }>('ever.boot.second');
    const p1 = probe((b) => seen.push(b));
    const p2: EverPlugin = {
      name: '@ever-zero/boot-second',
      provides: [{ ref: Ref2, impl: (ctx) => { seen.push(ctx.boot); return { ok: true }; } }],
    };
    const runtime = await bootFromPlugins(baseOpts({ boot }), [p1, p2]);
    runtime.registry.resolve(ProbeRef);
    runtime.registry.resolve(Ref2);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(boot);
    expect(seen[1]).toBe(boot);
  });
});
