/**
 * Behavioral tests for the @ever-zero/plugin authoring surface, exercised the way the kernel drives it.
 *
 * @ever-zero/plugin is the *authoring* package: typed identity (`definePlugin`), phantom-typed tokens
 * (`defineToken`/`definePoint`), and the predefined provider refs / extension points. The kernel
 * (a separate package, out of scope) is what RESOLVES providers and ACCUMULATES contributions.
 *
 * So these tests build a *minimal in-test fake kernel* (a `CapabilityRegistry` + a hook driver)
 * over the REAL tokens/points/plugin shapes this package exports, and assert the spec's acceptance
 * scenarios hold for plugins authored with the real `definePlugin`. Every external/IO dependency
 * (agent/LLM, git remote, network fetch, filesystem) is a `vi.fn()` fake — nothing real is touched.
 *
 * Acceptance scenarios covered (docs/specs/001-plugin-kernel/spec.md):
 *   #1 provider binds as the single resolved impl   #2 first/bail: exactly one wins
 *   #3 contributions all accumulate                  #4 config waterfall deep-merge
 *   #5 build/deploy sequential+awaited, observe parallel/fire-and-forget
 *   #6 manifest read WITHOUT executing the plugin    #8 same-ref redeclare in scope = error
 */

import { describe, expect, it, vi } from 'vitest';
import {
  definePlugin,
  defineToken,
  definePoint,
  AgentProviderRef,
  GitProviderRef,
  DataSourceRef,
  ProtocolPoint,
  ObservabilityPoint,
  type EverPlugin,
  type ProviderRef,
  type ExtensionPoint,
  type Registrar,
  type EverManifest,
  type AgentProvider,
  type GitProvider,
  type DataSource,
  type ProtocolContribution,
  type ObservabilityContribution,
  type Config,
  type Env,
  type Event,
} from '../src/index.js';

// ---------------------------------------------------------------------------
// A minimal in-test fake of the kernel's CapabilityRegistry (data-model "CapabilityRegistry").
// This is NOT the package under test — it's the harness that drives the real tokens/points so the
// authored plugins' contract can be observed. Mirrors the documented first/bail + accumulate rules.
// ---------------------------------------------------------------------------

function deepMerge<T extends Record<string, unknown>>(base: T, patch: Record<string, unknown>): T {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    const prev = out[k];
    if (
      v && typeof v === 'object' && !Array.isArray(v) &&
      prev && typeof prev === 'object' && !Array.isArray(prev)
    ) {
      out[k] = deepMerge(prev as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out as T;
}

class FakeRegistry {
  private readonly providers = new Map<string, unknown>();
  private readonly points = new Map<string, unknown[]>();

  /** first/bail bind: the FIRST impl for a ref wins; a same-ref redeclare in scope is an error (#8). */
  bind<T>(ref: ProviderRef<T>, impl: T): void {
    if (this.providers.has(ref.id)) {
      throw new Error(`provider for "${ref.id}" already bound in this scope`);
    }
    this.providers.set(ref.id, impl);
  }

  resolve<T>(ref: ProviderRef<T>): T {
    if (!this.providers.has(ref.id)) throw new Error(`unresolved provider "${ref.id}"`);
    return this.providers.get(ref.id) as T;
  }

  has<T>(ref: ProviderRef<T>): boolean {
    return this.providers.has(ref.id);
  }

  contribute<T>(point: ExtensionPoint<T>, item: T): void {
    const list = this.points.get(point.id) ?? [];
    list.push(item);
    this.points.set(point.id, list);
  }

  contributions<T>(point: ExtensionPoint<T>): readonly T[] {
    return (this.points.get(point.id) ?? []) as readonly T[];
  }

  /** The Registrar handed to plugin.register(reg). */
  registrar(): Registrar {
    return { get: (point) => ({ add: (item) => this.contribute(point, item) }) };
  }
}

/**
 * Resolve providers across plugins using first/bail over a config-selected order (#1, #2).
 * `selection[ref.id]` names the plugin that wins; plugins are visited in `selection` order so the
 * SELECTED plugin binds first and the loser never binds (the registry's bind() also enforces it).
 */
function resolveProviders(
  plugins: EverPlugin[],
  reg: FakeRegistry,
  selection: Record<string, string>,
): void {
  for (const [refId, winnerName] of Object.entries(selection)) {
    const winner = plugins.find((p) => p.name === winnerName);
    const provision = winner?.provides?.find((pr) => pr.ref.id === refId);
    if (!provision) continue;
    const impl =
      typeof provision.impl === 'function'
        ? (provision.impl as (ctx: unknown) => unknown)({
            cache: { write: () => undefined },
          })
        : provision.impl;
    reg.bind(provision.ref as ProviderRef<unknown>, impl);
  }
}

/** Run the config waterfall: deep-merge each plugin's config() patch in order (#4, FR-007). */
function runConfigWaterfall(plugins: EverPlugin[], env: Env): Config {
  let acc: Config = {};
  for (const p of plugins) {
    const patch = p.hooks?.config?.(acc, env);
    if (patch) acc = deepMerge(acc as Record<string, unknown>, patch);
  }
  return acc;
}

// ---------------------------------------------------------------------------
// Acceptance #1 + #2 — provider resolution: exactly one wins, first/bail.
// ---------------------------------------------------------------------------

describe('provider resolution (first/bail, exactly one wins)', () => {
  it('#1 binds the selected plugin impl as the single resolved provider for the token', () => {
    // Fake AgentProvider returning a canned output — no real model/LLM.
    const generate = vi.fn(async () => ({ text: 'canned output' }));
    const fakeAgent: AgentProvider = { generate } as unknown as AgentProvider;

    const plugin = definePlugin({
      name: 'ever-plugin-agent',
      provides: [{ ref: AgentProviderRef, impl: fakeAgent }],
    });

    const reg = new FakeRegistry();
    resolveProviders([plugin], reg, { [AgentProviderRef.id]: 'ever-plugin-agent' });

    const resolved = reg.resolve(AgentProviderRef);
    expect(resolved).toBe(fakeAgent);
    expect(generate).not.toHaveBeenCalled(); // resolution binds, it does not invoke.
  });

  it('#2 two plugins provide the same ref; config selects one; the other never binds', () => {
    const winnerGit: GitProvider = { resolveRef: vi.fn(async () => 'deadbeef-winner') };
    const loserGit: GitProvider = { resolveRef: vi.fn(async () => 'cafef00d-loser') };

    const winner = definePlugin({
      name: 'ever-plugin-git-github',
      provides: [{ ref: GitProviderRef, impl: winnerGit }],
    });
    const loser = definePlugin({
      name: 'ever-plugin-git-gitlab',
      provides: [{ ref: GitProviderRef, impl: loserGit }],
    });

    const reg = new FakeRegistry();
    // ever.yml selects github.
    resolveProviders([winner, loser], reg, { [GitProviderRef.id]: 'ever-plugin-git-github' });

    expect(reg.resolve(GitProviderRef)).toBe(winnerGit);
    expect(reg.resolve(GitProviderRef)).not.toBe(loserGit);
  });

  it('the resolved provider is the one actually used (fake git remote, awaited)', async () => {
    const resolveRef = vi.fn(async (repo: string, ref: string) => `sha-for-${repo}@${ref}`);
    const fakeGit: GitProvider = { resolveRef };

    const plugin = definePlugin({
      name: 'ever-plugin-git',
      provides: [{ ref: GitProviderRef, impl: fakeGit }],
    });
    const reg = new FakeRegistry();
    resolveProviders([plugin], reg, { [GitProviderRef.id]: 'ever-plugin-git' });

    const git = reg.resolve(GitProviderRef);
    const sha = await git.resolveRef?.('acme/site', 'main');
    expect(sha).toBe('sha-for-acme/site@main');
    expect(resolveRef).toHaveBeenCalledWith('acme/site', 'main');
  });

  it('#8 redeclaring the same ref in the same scope is a reported error, not a silent clobber', () => {
    const reg = new FakeRegistry();
    reg.bind(DataSourceRef, { fetch: () => ({}) } satisfies DataSource);
    expect(() => reg.bind(DataSourceRef, { fetch: () => ({ other: true }) })).toThrow(
      /already bound/,
    );
  });

  it('a provider given as a factory is invoked with the least-privilege context', () => {
    const factory = vi.fn((ctx: { cache: { write: (k: string, v: unknown) => void } }) => {
      ctx.cache.write('warm', 1);
      return { fetch: () => ({ from: 'factory' }) } satisfies DataSource;
    });
    const plugin = definePlugin({
      name: 'ever-plugin-factory',
      provides: [{ ref: DataSourceRef, impl: factory }],
    });
    const reg = new FakeRegistry();
    resolveProviders([plugin], reg, { [DataSourceRef.id]: 'ever-plugin-factory' });

    expect(factory).toHaveBeenCalledOnce();
    expect((reg.resolve(DataSourceRef).fetch as () => unknown)()).toEqual({ from: 'factory' });
  });
});

// ---------------------------------------------------------------------------
// Acceptance #3 — contributions accumulate, all stay active.
// ---------------------------------------------------------------------------

describe('contribution accumulation (all kept, none overrides)', () => {
  it('#3 every contribution to a point from multiple plugins is kept and active', () => {
    const handlerA = vi.fn();
    const handlerB = vi.fn();

    const a = definePlugin({
      name: 'ever-plugin-rest',
      register(reg) {
        reg.get(ProtocolPoint).add({ path: '/users', build: handlerA });
      },
    });
    const b = definePlugin({
      name: 'ever-plugin-graphql',
      register(reg) {
        reg.get(ProtocolPoint).add({ path: '/graphql', build: handlerB });
      },
    });

    const reg = new FakeRegistry();
    for (const p of [a, b]) p.register?.(reg.registrar());

    const routes = reg.contributions(ProtocolPoint);
    expect(routes.map((r) => r.path)).toEqual(['/users', '/graphql']);
    expect(routes).toHaveLength(2); // b did not override a.
  });

  it('contributions to DIFFERENT points are inferred independently and kept separate', () => {
    const plugin = definePlugin({
      name: 'ever-plugin-multi',
      register(reg) {
        reg.get(ProtocolPoint).add({ path: '/p', build: () => undefined });
        reg.get(ObservabilityPoint).add({ name: 'otel', emit: () => undefined });
      },
    });
    const reg = new FakeRegistry();
    plugin.register?.(reg.registrar());

    expect(reg.contributions(ProtocolPoint)).toHaveLength(1);
    expect(reg.contributions(ObservabilityPoint)).toHaveLength(1);
    expect(reg.contributions<ProtocolContribution>(ProtocolPoint)[0]?.path).toBe('/p');
    expect(reg.contributions<ObservabilityContribution>(ObservabilityPoint)[0]?.name).toBe('otel');
  });

  it('a freshly minted custom point accumulates exactly like the predefined ones', () => {
    interface JobContribution {
      cron: string;
    }
    const JobPoint = definePoint<JobContribution>('ever.jobs');
    const reg = new FakeRegistry();
    reg.contribute(JobPoint, { cron: '* * * * *' });
    reg.contribute(JobPoint, { cron: '0 0 * * *' });
    expect(reg.contributions(JobPoint).map((j) => j.cron)).toEqual(['* * * * *', '0 0 * * *']);
  });
});

// ---------------------------------------------------------------------------
// Acceptance #4 — config waterfall (deep merge, in order).
// ---------------------------------------------------------------------------

describe('config waterfall (deep-merged, ordered)', () => {
  it('#4 each plugin partial config deep-merges into the accumulated config', () => {
    const base = definePlugin({
      name: 'ever-plugin-base',
      hooks: { config: () => ({ render: { budget: 5, tier: 'static' } }) },
    });
    const refine = definePlugin({
      name: 'ever-plugin-refine',
      // Refines a nested key; sibling keys from `base` must survive the merge.
      hooks: { config: (cfg) => ({ render: { budget: 10 }, extra: cfg.render ? true : false }) },
    });

    const merged = runConfigWaterfall([base, refine], { mode: 'dev' });
    expect(merged).toEqual({
      render: { budget: 10, tier: 'static' }, // budget overridden, tier preserved (deep merge).
      extra: true, // refine saw the accumulated config from base.
    });
  });

  it('a plugin that taps no config hook leaves the waterfall unchanged', () => {
    const noop = definePlugin({ name: 'ever-plugin-noop' });
    const one = definePlugin({
      name: 'ever-plugin-one',
      hooks: { config: () => ({ a: 1 }) },
    });
    expect(runConfigWaterfall([noop, one, noop], {})).toEqual({ a: 1 });
  });
});

// ---------------------------------------------------------------------------
// Acceptance #5 — lifecycle phase semantics: build/deploy sequential+awaited, observe parallel.
// ---------------------------------------------------------------------------

describe('lifecycle phases (resolution kinds)', () => {
  it('#5 build hooks run in order and are awaited (sequential)', async () => {
    const order: string[] = [];
    const mk = (name: string, delay: number): EverPlugin =>
      definePlugin({
        name,
        hooks: {
          build: async () => {
            await new Promise((r) => setTimeout(r, delay));
            order.push(name);
          },
        },
      });

    // first declared has the LONGER delay; sequential awaiting must still keep declaration order.
    const plugins = [mk('ever-plugin-a', 20), mk('ever-plugin-b', 1)];

    const ctx = { outputMode: 'static', cache: { write: vi.fn() } };
    for (const p of plugins) await p.hooks?.build?.(ctx); // sequential driver

    expect(order).toEqual(['ever-plugin-a', 'ever-plugin-b']);
  });

  it('#5 observe hooks fire as side-effects without affecting each other (parallel/fire-and-forget)', () => {
    const sinkA = vi.fn();
    const sinkB = vi.fn(() => {
      throw new Error('sink B blew up'); // a bad sink must not stop others (fire-and-forget).
    });

    const a = definePlugin({ name: 'ever-plugin-otel', hooks: { observe: sinkA } });
    const b = definePlugin({ name: 'ever-plugin-bad', hooks: { observe: sinkB } });

    const event: Event = { type: 'render.complete', ms: 12 };
    // Parallel/fire-and-forget driver: isolate each sink's failure (FR-017).
    for (const p of [a, b]) {
      try {
        p.hooks?.observe?.(event);
      } catch {
        /* contained */
      }
    }

    expect(sinkA).toHaveBeenCalledWith(event);
    expect(sinkB).toHaveBeenCalledWith(event);
  });

  it('deploy hook receives the artifact and ships it via a fake DeployTarget (awaited)', async () => {
    const ship = vi.fn(async () => undefined);
    const plugin = definePlugin({
      name: 'ever-plugin-deploy',
      hooks: {
        deploy: async (ctx) => {
          await (ctx.target as { deploy: (a: unknown) => Promise<void> }).deploy(ctx.artifact);
        },
      },
    });

    await plugin.hooks?.deploy?.({ artifact: 'ever.output/', target: { deploy: ship } });
    expect(ship).toHaveBeenCalledWith('ever.output/');
  });
});

// ---------------------------------------------------------------------------
// apply / enforce — applicability filtering and ordering vs core (FR-019).
// ---------------------------------------------------------------------------

describe('apply (mode filter) and enforce (ordering)', () => {
  const applies = (p: EverPlugin, mode: 'dev' | 'build' | 'deploy', cfg: Config, env: Env) => {
    if (p.apply === undefined) return true;
    if (typeof p.apply === 'function') return p.apply(cfg, env);
    return p.apply === mode;
  };

  it('a string `apply` filters the plugin to that mode only', () => {
    const devOnly = definePlugin({ name: 'ever-plugin-dev', apply: 'dev' });
    expect(applies(devOnly, 'dev', {}, {})).toBe(true);
    expect(applies(devOnly, 'build', {}, {})).toBe(false);
  });

  it('a predicate `apply` is evaluated against (config, env)', () => {
    const predicate = vi.fn((_cfg: Config, env: Env) => env.CI === true);
    const ciOnly = definePlugin({ name: 'ever-plugin-ci', apply: predicate });
    expect(applies(ciOnly, 'build', {}, { CI: true })).toBe(true);
    expect(applies(ciOnly, 'build', {}, { CI: false })).toBe(false);
    expect(predicate).toHaveBeenCalledTimes(2);
  });

  it('enforce orders pre before core before post', () => {
    const order = (p: EverPlugin) => (p.enforce === 'pre' ? 0 : p.enforce === 'post' ? 2 : 1);
    const plugins = [
      definePlugin({ name: 'post-x', enforce: 'post' }),
      definePlugin({ name: 'core-x' }),
      definePlugin({ name: 'pre-x', enforce: 'pre' }),
    ];
    const sorted = [...plugins].sort((a, b) => order(a) - order(b)).map((p) => p.name);
    expect(sorted).toEqual(['pre-x', 'core-x', 'post-x']);
  });
});

// ---------------------------------------------------------------------------
// Acceptance #6 — manifest is read WITHOUT executing the plugin (least privilege).
// ---------------------------------------------------------------------------

describe('manifest read without execution (FR-012, least privilege)', () => {
  it('#6 a EverManifest from package.json "ever" is parseable as data, no module load', () => {
    // Simulates a stub fetch/read of package.json — the plugin module is NEVER imported.
    const packageJson = JSON.stringify({
      name: 'ever-plugin-acme-shop',
      ever: {
        provides: ['ever.datasource'],
        contributes: ['ever.protocol'],
        needs: { net: ['api.acme-shop.com'], secrets: ['ACME_SHOP_KEY'] },
        configSchema: './ever.schema.json',
      },
    });

    const parsed = JSON.parse(packageJson) as { name: string; ever: EverManifest };
    const manifest = parsed.ever;

    expect(parsed.name).toBe('ever-plugin-acme-shop');
    expect(manifest.provides).toContain('ever.datasource');
    expect(manifest.contributes).toContain('ever.protocol');
    // secrets are NAMES only — never values (FR-015).
    expect(manifest.needs?.secrets).toEqual(['ACME_SHOP_KEY']);
    expect(manifest.needs?.net).toEqual(['api.acme-shop.com']);
  });

  it('the manifest provide/contribute ids line up with the typed token ids they name', () => {
    // The manifest is string data; the tokens are typed. They MUST agree on ids so the kernel can
    // cross-reference what a plugin claims (manifest) with what it provides (typed `provides`).
    const manifest: EverManifest = {
      name: 'ever-plugin-x',
      provides: [DataSourceRef.id, AgentProviderRef.id],
      contributes: [ProtocolPoint.id],
    };
    expect(manifest.provides).toEqual(['ever.datasource', 'ever.agent']);
    expect(manifest.contributes).toEqual(['ever.protocol']);
  });

  it('a least-privilege grant equals exactly the declared needs — no widening (FR-014)', () => {
    const needs = { net: ['api.acme-shop.com'], secrets: ['ACME_SHOP_KEY'], fs: ['./data'] };
    const manifest: EverManifest = { name: 'ever-plugin-acme', needs };
    // The "grant" the kernel derives is exactly `needs`; an undeclared host is NOT in the grant.
    const grant = manifest.needs ?? {};
    expect(grant.net).toEqual(['api.acme-shop.com']);
    expect(grant.net).not.toContain('evil.example.com');
    expect(grant.secrets).toEqual(['ACME_SHOP_KEY']);
  });
});

// ---------------------------------------------------------------------------
// Token / point identity — the brand is stable and ids are unique per capability.
// ---------------------------------------------------------------------------

describe('token & point identity (runtime surface)', () => {
  it('every predefined provider ref has a unique, stable "ever.*" id', () => {
    const refs = [AgentProviderRef, GitProviderRef, DataSourceRef];
    const ids = refs.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length); // all unique
    expect(ids.every((id) => id.startsWith('ever.'))).toBe(true);
  });

  it('defineToken and definePoint with the same id are distinct kinds but share the id string', () => {
    const ref = defineToken<DataSource>('ever.dup');
    const point = definePoint<ProtocolContribution>('ever.dup');
    expect(ref.id).toBe(point.id); // ids can collide as strings...
    expect(ref).not.toBe(point); // ...but the objects are distinct instances.
  });

  it('definePlugin preserves referential identity for a fully-shaped plugin too', () => {
    const input: EverPlugin = {
      name: 'ever-plugin-id',
      provides: [{ ref: DataSourceRef, impl: { fetch: () => ({}) } }],
    };
    expect(definePlugin(input)).toBe(input);
  });
});
