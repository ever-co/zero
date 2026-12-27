/**
 * End-to-end kernel boot — the integration acceptance scenarios.
 *
 *   #1  a selected provider's impl binds as the single resolved provider
 *   #2  two plugins provide the same layer; first/bail + selection picks one
 *   #3  contributions from many plugins all accumulate
 *   #9  a plugin that throws during a phase is contained (degraded), not fatal
 *   #12 providers are resolved once at boot; the registry holds resolved tokens
 *
 * All providers/contributions are in-test fakes; the secrets provider is mocked.
 * No network, no real model/LLM, no real git, no filesystem writes.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  bootFromPlugins,
  providerRef,
  extensionPoint,
  KernelError,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
} from '../src/index.js';

// --- Fakes standing in for the out-of-scope vendor plugins ---------------------

interface GitProvider {
  host: string;
  clone(): string;
}
const GitRef = providerRef<GitProvider>('ever.git.provider');
const ProtocolPoint = extensionPoint<string>('ever.protocol');

/** A fake secrets backend — never touches process.env. */
const fakeSecrets: SecretsProvider = {
  get: vi.fn((name: string) => (name === 'GITHUB_TOKEN' ? 'tok_123' : undefined)),
  has: (name: string) => name === 'GITHUB_TOKEN',
};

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

describe('kernel boot — provider resolution (acceptance #1)', () => {
  it('binds a sole unselected provider and resolves it from the registry', async () => {
    const github: EverPlugin = {
      name: '@ever-zero/git-github',
      provides: [{ ref: GitRef, impl: { host: 'github.com', clone: () => 'gh' } }],
    };

    const runtime = await bootFromPlugins(baseOpts(), [github]);
    const resolved = runtime.registry.resolve(GitRef);
    expect(resolved.host).toBe('github.com');
    expect(resolved.clone()).toBe('gh');
    expect(runtime.degraded).toEqual([]);
  });

  it('passes a least-privilege PluginContext to a provider factory (FR-014)', async () => {
    const CtxRef = providerRef<{ plugin: string; net: readonly string[] }>('ever.ctx.probe');
    let captured: { plugin: string; net: readonly string[] } | undefined;
    const plugin: EverPlugin = {
      name: '@ever-zero/probe',
      provides: [
        {
          ref: CtxRef,
          impl: (ctx) => {
            captured = { plugin: ctx.plugin, net: ctx.grant.net };
            return captured;
          },
        },
      ],
    };
    // grant comes from the synthesized manifest (no needs) → closed net list.
    const runtime = await bootFromPlugins(baseOpts(), [plugin]);
    runtime.registry.resolve(CtxRef);
    expect(captured?.plugin).toBe('@ever-zero/probe');
    expect(captured?.net).toEqual([]);
  });
});

describe('kernel boot — first/bail selection (acceptance #2)', () => {
  it('selects exactly one winner among same-layer providers; the loser does not bind', async () => {
    const gitFactory = vi.fn(() => ({ host: 'github.com', clone: () => 'gh' }));
    const gitlabFactory = vi.fn(() => ({ host: 'gitlab.com', clone: () => 'gl' }));

    const github: EverPlugin = {
      name: '@ever-zero/git-github',
      provides: [{ ref: GitRef, impl: gitFactory }],
    };
    const gitlab: EverPlugin = {
      name: '@ever-zero/git-gitlab',
      provides: [{ ref: GitRef, impl: gitlabFactory }],
    };

    // ever.yml selects "github" for the git layer.
    const runtime = await bootFromPlugins(
      baseOpts({ selection: { providers: { git: 'github' }, extensions: [] } }),
      [github, gitlab],
    );

    const resolved = runtime.registry.resolve(GitRef);
    expect(resolved.host).toBe('github.com');
    // The losing provider's factory must NEVER be invoked (it did not bind).
    expect(gitlabFactory).not.toHaveBeenCalled();
  });

  it('throws PROVIDER_UNRESOLVED when a selected layer has no matching provider (FR-008, edge case)', async () => {
    const gitlab: EverPlugin = {
      name: '@ever-zero/git-gitlab',
      provides: [{ ref: GitRef, impl: { host: 'gitlab.com', clone: () => 'gl' } }],
    };
    // ever.yml selects "github" but only gitlab is installed.
    await expect(
      bootFromPlugins(
        baseOpts({ selection: { providers: { git: 'github' }, extensions: [] } }),
        [gitlab],
      ),
    ).rejects.toMatchObject({ code: 'PROVIDER_UNRESOLVED' });
  });

  it('two plugins providing the SAME unselected ref collide with TOKEN_REDECLARED (FR-016)', async () => {
    const a: EverPlugin = {
      name: '@ever-zero/git-a',
      provides: [{ ref: GitRef, impl: { host: 'a', clone: () => '' } }],
    };
    const b: EverPlugin = {
      name: '@ever-zero/git-b',
      provides: [{ ref: GitRef, impl: { host: 'b', clone: () => '' } }],
    };
    // No selection to disambiguate → ambiguous → redeclaration error.
    await expect(bootFromPlugins(baseOpts(), [a, b])).rejects.toMatchObject({
      code: 'TOKEN_REDECLARED',
    });
  });
});

describe('kernel boot — contributions accumulate (acceptance #3)', () => {
  it('keeps every contribution from every plugin to the same point', async () => {
    const rest: EverPlugin = {
      name: '@ever-zero/protocol-rest',
      register(reg) {
        reg.get(ProtocolPoint).add('rest');
      },
    };
    const graphql: EverPlugin = {
      name: '@ever-zero/protocol-graphql',
      register(reg) {
        reg.get(ProtocolPoint).add('graphql');
      },
    };

    const runtime = await bootFromPlugins(baseOpts(), [rest, graphql]);
    expect([...runtime.registry.contributions(ProtocolPoint)].sort()).toEqual(['graphql', 'rest']);
  });
});

describe('kernel boot — extensions selection gates contributions (FR-008)', () => {
  const rest: EverPlugin = {
    name: '@ever-zero/protocol-rest',
    register(reg) {
      reg.get(ProtocolPoint).add('rest');
    },
  };
  const graphql: EverPlugin = {
    name: '@ever-zero/protocol-graphql',
    register(reg) {
      reg.get(ProtocolPoint).add('graphql');
    },
  };

  it('registers ONLY contributions from plugins named in ever.yml `extensions`', async () => {
    // ever.yml switches on only the `graphql` extension → rest is gated OUT, so
    // its register() never runs and `rest` never reaches the registry.
    const runtime = await bootFromPlugins(
      baseOpts({ selection: { providers: {}, extensions: ['graphql'] } }),
      [rest, graphql],
    );
    expect([...runtime.registry.contributions(ProtocolPoint)]).toEqual(['graphql']);
  });

  it('an empty/absent `extensions` list keeps the default = all enabled (prior behavior)', async () => {
    const runtime = await bootFromPlugins(
      baseOpts({ selection: { providers: {}, extensions: [] } }),
      [rest, graphql],
    );
    expect([...runtime.registry.contributions(ProtocolPoint)].sort()).toEqual(['graphql', 'rest']);
  });

  it('matches a bare capability name against an `ever-plugin-` prefixed package', async () => {
    // `extensions: ["acme"]` enables `ever-plugin-acme` (prefix stripped) and
    // gates the unrelated `@ever-zero/protocol-rest` out.
    const acme: EverPlugin = {
      name: 'ever-plugin-acme',
      register(reg) {
        reg.get(ProtocolPoint).add('acme');
      },
    };
    const runtime = await bootFromPlugins(
      baseOpts({ selection: { providers: {}, extensions: ['acme'] } }),
      [rest, acme],
    );
    expect([...runtime.registry.contributions(ProtocolPoint)]).toEqual(['acme']);
  });

  it('gating contributions does NOT gate provider binding (providers: surface is separate)', async () => {
    // A plugin gated OUT of the `extensions:` register surface still binds its
    // provider — provider selection is the `providers:` surface, not `extensions:`.
    const provider: EverPlugin = {
      name: '@ever-zero/git-github',
      provides: [{ ref: GitRef, impl: { host: 'github.com', clone: () => 'gh' } }],
      register(reg) {
        reg.get(ProtocolPoint).add('from-provider-plugin');
      },
    };
    const runtime = await bootFromPlugins(
      baseOpts({ selection: { providers: {}, extensions: ['graphql'] } }),
      [provider, graphql],
    );
    // provider still bound + resolvable…
    expect(runtime.registry.resolve(GitRef).host).toBe('github.com');
    // …but its contribution was gated out; only graphql's contribution remains.
    expect([...runtime.registry.contributions(ProtocolPoint)]).toEqual(['graphql']);
  });
});

describe('kernel boot — config waterfall before resolution (acceptance #4)', () => {
  it('deep-merges every plugin config() into the resolved runtime config', async () => {
    const a: EverPlugin = {
      name: '@ever-zero/a',
      hooks: { config: () => ({ render: { budget: 100 } }) },
    };
    const b: EverPlugin = {
      name: '@ever-zero/b',
      hooks: { config: () => ({ render: { theme: 'dark' } }) },
    };
    const runtime = await bootFromPlugins(baseOpts(), [a, b]);
    expect(runtime.config).toEqual({ render: { budget: 100, theme: 'dark' } });
  });
});

describe('kernel boot — failure isolation (acceptance #9)', () => {
  it('contains a plugin that throws in config(); it degrades, others still boot', async () => {
    const bad: EverPlugin = {
      name: '@ever-zero/bad',
      hooks: {
        config: () => {
          throw new Error('bad config');
        },
      },
    };
    const good: EverPlugin = {
      name: '@ever-zero/good',
      hooks: { config: () => ({ ok: true }) },
      provides: [{ ref: GitRef, impl: { host: 'github.com', clone: () => 'gh' } }],
    };

    const runtime = await bootFromPlugins(baseOpts(), [bad, good]);
    // The good plugin still resolved and its config still merged.
    expect(runtime.config).toEqual({ ok: true });
    expect(runtime.registry.resolve(GitRef).host).toBe('github.com');
    // The bad plugin is reported as degraded, not fatal.
    expect(runtime.degraded).toContain('@ever-zero/bad');
  });
});

describe('kernel boot — resolve once, never per-request (acceptance #12, FR-010)', () => {
  it('the singleton factory runs at most once across repeated resolves post-boot', async () => {
    const factory = vi.fn(() => ({ host: 'github.com', clone: () => 'gh' }));
    const github: EverPlugin = {
      name: '@ever-zero/git-github',
      provides: [{ ref: GitRef, impl: factory, lifetime: 'singleton' }],
    };
    const runtime = await bootFromPlugins(baseOpts(), [github]);

    const r1 = runtime.registry.resolve(GitRef);
    const r2 = runtime.registry.resolve(GitRef);
    const r3 = runtime.registry.resolve(GitRef);
    expect(r1).toBe(r2);
    expect(r2).toBe(r3);
    expect(factory).toHaveBeenCalledTimes(1);
  });
});

describe('kernel boot — applicability filtering (acceptance, FR-019)', () => {
  it('skips a plugin whose apply mode does not match the boot mode', async () => {
    const buildOnly: EverPlugin = {
      name: '@ever-zero/build-only',
      apply: 'build',
      provides: [{ ref: GitRef, impl: { host: 'should-not-bind', clone: () => '' } }],
    };
    // Boot in 'dev' mode → the build-only plugin is filtered out → ref unbound.
    const runtime = await bootFromPlugins(baseOpts({ mode: 'dev' }), [buildOnly]);
    expect(() => runtime.registry.resolve(GitRef)).toThrow(KernelError);
  });
});

describe('post-boot phases (acceptance #5)', () => {
  it('runs build sequentially after boot and rejects if called before boot()', async () => {
    const order: string[] = [];
    const plugin: EverPlugin = {
      name: '@ever-zero/builder',
      hooks: {
        build: async () => {
          await new Promise((r) => setTimeout(r, 1));
          order.push('build');
        },
      },
    };
    const { createKernel, discoveredFromPlugins } = await import('../src/index.js');
    const kernel = createKernel(baseOpts());

    // Calling a post-boot phase before boot() is a usage error.
    await expect(kernel.runSequential('build', {})).rejects.toThrow(/before boot/);

    await kernel.boot(discoveredFromPlugins([plugin]));
    await kernel.runSequential('build', { outputMode: 'static' });
    expect(order).toEqual(['build']);
  });

  it('fires observe in parallel (fire-and-forget) and contains an observer throw', async () => {
    const seen: string[] = [];
    const plugin: EverPlugin = {
      name: '@ever-zero/telemetry',
      hooks: {
        observe: () => {
          seen.push('observed');
        },
      },
    };
    const bad: EverPlugin = {
      name: '@ever-zero/bad-observer',
      hooks: {
        observe: () => {
          throw new Error('observer boom');
        },
      },
    };
    const { createKernel, discoveredFromPlugins } = await import('../src/index.js');
    const kernel = createKernel(baseOpts());
    await kernel.boot(discoveredFromPlugins([bad, plugin]));

    expect(() => kernel.fireParallel('observe', { type: 'request' })).not.toThrow();
    expect(seen).toEqual(['observed']);
  });
});
