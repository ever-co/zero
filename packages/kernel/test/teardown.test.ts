/**
 * Teardown / unload phase — the inverse of `load` (re-audit #8).
 *
 * `0 remove <name>` needs to cleanly unwire a plugin: whatever a plugin brought
 * in at load/setup (open handles, watchers, registered mounts, background work)
 * must be released. The kernel mirrors the load phase with a `teardown` phase,
 * driven by `kernel.unload()`. These tests assert the REAL behavior:
 *
 *  - a loaded plugin's `teardown` hook RUNS on unload (the headline scenario),
 *    against the same resolved registry/config the setup phases saw;
 *  - it runs SEQUENTIAL + awaited, in REVERSE load order (the inverse of boot);
 *  - `0 remove <name>` tears down only the named plugin;
 *  - a throwing teardown is contained (FR-017), not fatal;
 *  - calling unload before boot throws.
 *
 * Creds-free: in-test fake plugins + a mocked secrets provider. No network, no
 * model/LLM, no filesystem, no real git.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createKernel,
  discoveredFromPlugins,
  providerRef,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
  type TeardownCtx,
} from '../src/index.js';

/** A fake secrets backend — never touches process.env. */
const fakeSecrets: SecretsProvider = {
  get: vi.fn(() => undefined),
  has: () => false,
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

describe('teardown / unload phase (re-audit #8)', () => {
  it("runs a loaded plugin's teardown on unload, against the resolved setup surface", async () => {
    const GitRef = providerRef<{ host: string }>('ever.git.provider');
    let torn: TeardownCtx | undefined;

    const plugin: EverPlugin = {
      name: '@ever-zero/git-github',
      provides: [{ ref: GitRef, impl: { host: 'github.com' } }],
      hooks: {
        teardown: (ctx) => {
          torn = ctx;
        },
      },
    };

    const kernel = createKernel(baseOpts());
    const runtime = await kernel.boot(discoveredFromPlugins([plugin]));

    // Not torn down yet — teardown runs ONLY on an explicit unload.
    expect(torn).toBeUndefined();

    const unloaded = await kernel.unload({ reason: 'remove' });

    // The loaded plugin's teardown actually ran...
    expect(unloaded).toEqual(['@ever-zero/git-github']);
    expect(torn).toBeDefined();
    // ...and saw the SAME resolved surface the setup phases got: the bound
    // registry (so it can locate what it contributed), the merged config/env/mode.
    expect(torn!.registry).toBe(runtime.registry);
    expect((torn!.registry as typeof runtime.registry).resolve(GitRef).host).toBe('github.com');
    expect(torn!.config).toEqual(runtime.config);
    expect(torn!.env).toEqual({ NODE_ENV: 'test' });
    expect(torn!.mode).toBe('dev');
    // the reason the host gave for the unload is threaded through.
    expect(torn!.reason).toBe('remove');
  });

  it('tears down in REVERSE load order, sequential + awaited', async () => {
    const order: string[] = [];
    // Two plugins; load order is [first, second] (no enforce → discovery order).
    const first: EverPlugin = {
      name: '@ever-zero/first',
      hooks: {
        teardown: async () => {
          // sleep LONGER, yet `first` must still complete only AFTER `second` (it
          // tears down second) — reverse + awaited, no interleave.
          await new Promise((r) => setTimeout(r, 20));
          order.push('first');
        },
      },
    };
    const second: EverPlugin = {
      name: '@ever-zero/second',
      hooks: {
        teardown: async () => {
          await new Promise((r) => setTimeout(r, 1));
          order.push('second');
        },
      },
    };

    const kernel = createKernel(baseOpts());
    await kernel.boot(discoveredFromPlugins([first, second]));
    const unloaded = await kernel.unload();

    // REVERSE load order: last-loaded (`second`) tears down first.
    expect(unloaded).toEqual(['@ever-zero/second', '@ever-zero/first']);
    // SEQUENTIAL + awaited: despite `second` sleeping less, `first` only pushes
    // AFTER `second` finished (no interleave), so the recorded order matches.
    expect(order).toEqual(['second', 'first']);
  });

  it('`0 remove <name>` tears down ONLY the named plugin', async () => {
    const torn: string[] = [];
    const a: EverPlugin = { name: '@ever-zero/a', hooks: { teardown: () => void torn.push('a') } };
    const b: EverPlugin = { name: '@ever-zero/b', hooks: { teardown: () => void torn.push('b') } };

    const kernel = createKernel(baseOpts());
    await kernel.boot(discoveredFromPlugins([a, b]));

    const unloaded = await kernel.unload({ plugin: '@ever-zero/a', reason: 'remove' });
    expect(unloaded).toEqual(['@ever-zero/a']);
    expect(torn).toEqual(['a']); // b is untouched

    // b can still be removed afterward — independent unloads work.
    const second = await kernel.unload({ plugin: '@ever-zero/b' });
    expect(second).toEqual(['@ever-zero/b']);
    expect(torn).toEqual(['a', 'b']);
  });

  it('removing a name that no loaded plugin matches is a no-op', async () => {
    const plugin: EverPlugin = { name: '@ever-zero/present', hooks: { teardown: vi.fn() } };
    const kernel = createKernel(baseOpts());
    await kernel.boot(discoveredFromPlugins([plugin]));

    const unloaded = await kernel.unload({ plugin: '@ever-zero/absent' });
    expect(unloaded).toEqual([]);
    expect(plugin.hooks!.teardown).not.toHaveBeenCalled();
  });

  it('a plugin without a teardown hook is simply skipped (nothing to tear down)', async () => {
    const torn: string[] = [];
    const withHook: EverPlugin = {
      name: '@ever-zero/with',
      hooks: { teardown: () => void torn.push('with') },
    };
    const withoutHook: EverPlugin = { name: '@ever-zero/without' };

    const kernel = createKernel(baseOpts());
    await kernel.boot(discoveredFromPlugins([withHook, withoutHook]));

    const unloaded = await kernel.unload();
    expect(unloaded).toEqual(['@ever-zero/with']); // only the plugin that tapped teardown
    expect(torn).toEqual(['with']);
  });

  it('a throwing teardown is contained (FR-017) so siblings still tear down', async () => {
    const torn: string[] = [];
    // load order [bad, good]; reverse teardown order is [good, bad].
    const bad: EverPlugin = {
      name: '@ever-zero/bad',
      hooks: {
        teardown: () => {
          throw new Error('dispose boom');
        },
      },
    };
    const good: EverPlugin = {
      name: '@ever-zero/good',
      hooks: { teardown: () => void torn.push('good') },
    };

    const kernel = createKernel(baseOpts());
    await kernel.boot(discoveredFromPlugins([bad, good]));

    // unload does not throw even though `bad`'s teardown does — the throw is
    // contained + attributed (FR-017), exactly like a boot-phase throw.
    const unloaded = await kernel.unload({ reason: 'remove' });
    expect(unloaded).toEqual(['@ever-zero/good', '@ever-zero/bad']); // both attempted, reverse order
    expect(torn).toEqual(['good']); // the good sibling completed despite bad throwing
  });

  it('unload before boot throws (no captured load order yet)', async () => {
    const kernel = createKernel(baseOpts());
    await expect(kernel.unload()).rejects.toThrow(/before boot/);
  });
});
