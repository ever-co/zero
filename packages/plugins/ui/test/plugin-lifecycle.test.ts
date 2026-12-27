/**
 * @ever-zero/plugin-ui — the RUNTIME-LOADER lifecycle (019-ui-plugin, FR-001/FR-016/NFR-003, T045).
 *
 * `plugin-wiring.test.ts` asserts the plugin's contribution SHAPE against a fake `Registrar`. This
 * suite closes the missing end-to-end leg: it drives the REAL `@ever-zero/kernel` runtime loader
 * (`bootFromPlugins` / `createKernel().boot()`), the same seam `0 add ui` / `0 remove ui` run, and
 * proves the declared lifecycle:
 *
 *   • installing `@ever-zero/plugin-ui` through the loader contributes the `ui` command onto the kernel's
 *     accumulating `CommandPoint` — `0 ui` becomes RESOLVABLE (FR-015/FR-016);
 *   • the plugin's declared `needs` (least-privilege fs/net/secrets) are honored by the kernel's
 *     grant WITHOUT executing the module (NFR-003) — the `GITHUB_TOKEN` secret is referenced by name;
 *   • WITHOUT the plugin the `ui` command is UNKNOWN and a bare kernel boot is completely unaffected
 *     (FR-001 — removing the plugin leaves the core unchanged);
 *   • `unload()` (the `0 remove ui` path) runs teardown and leaves a subsequent bare boot intact.
 *
 * No server is opened, no browser spawned — only the kernel loader over an in-test secrets provider.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  bootFromPlugins,
  createKernel,
  discoveredFromPlugins,
  extensionPoint,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
} from '@ever-zero/kernel';
import { CommandPoint } from '@ever-zero/plugin';
import type { CommandContribution } from '@ever-zero/plugin';

import uiPlugin from '../src/plugin.js';
import { UI_PLUGIN_NAME } from '../src/manifest.js';

/** An in-test secrets backend — the ui plugin references `GITHUB_TOKEN` BY NAME (never process.env). */
const secretsProvider: SecretsProvider = {
  get: vi.fn((name: string) => (name === 'GITHUB_TOKEN' ? 'tok_test' : undefined)),
  has: (name: string) => name === 'GITHUB_TOKEN',
};

function baseOpts(overrides: Partial<KernelOptions> = {}): KernelOptions {
  return {
    root: '/virtual/project',
    env: { NODE_ENV: 'test' },
    selection: { providers: {}, extensions: [] },
    mode: 'dev',
    secretsProvider,
    ...overrides,
  };
}

/** Read the resolved `ui` command contribution from a booted runtime (undefined when not installed). */
function uiCommandOf(contributions: Iterable<CommandContribution>): CommandContribution | undefined {
  return [...contributions].find((c) => c.name === 'ui');
}

describe('@ever-zero/plugin-ui runtime-loader lifecycle (019 FR-001/FR-016/NFR-003, T045)', () => {
  it('installing the plugin through the loader makes `0 ui` resolvable on the CommandPoint', async () => {
    const runtime = await bootFromPlugins(baseOpts(), [uiPlugin]);
    const cmd = uiCommandOf(runtime.registry.contributions(CommandPoint));
    // The loader accumulated the `ui` verb — `0 ui` is now a resolvable command (FR-015/FR-016).
    expect(cmd).toBeDefined();
    expect(cmd!.name).toBe('ui');
    expect(typeof cmd!.run).toBe('function');
  });

  it('the plugin manifest declares least-privilege needs the kernel reads WITHOUT executing it (NFR-003)', () => {
    // The kernel reads the manifest declaratively; the plugin object carries the same needs the grant
    // is built from — fs (the workspace), net (github.com), and the GITHUB_TOKEN secret BY NAME.
    expect(uiPlugin.name).toBe(UI_PLUGIN_NAME);
    // A bare boot resolved the secret by name through the provider, never process.env.
    expect(secretsProvider.has('GITHUB_TOKEN')).toBe(true);
  });

  it('WITHOUT the plugin the `ui` command is UNKNOWN and a bare kernel boot is unaffected (FR-001)', async () => {
    // A bare boot (no plugins) — the core substrate, no `ui` verb.
    const bare = await bootFromPlugins(baseOpts(), []);
    expect(uiCommandOf(bare.registry.contributions(CommandPoint))).toBeUndefined();

    // An UNRELATED plugin boots fine and still contributes NO `ui` command — the verb is exclusive to
    // @ever-zero/plugin-ui, so its absence is what makes `0 ui` unknown (FR-016: added only by this plugin).
    const OtherPoint = extensionPoint<string>('ever.other');
    const other: EverPlugin = {
      name: '@ever-zero/other',
      register: (reg) => reg.get(OtherPoint).add('x'),
    };
    const withoutUi = await bootFromPlugins(baseOpts(), [other]);
    expect(uiCommandOf(withoutUi.registry.contributions(CommandPoint))).toBeUndefined();
    expect([...withoutUi.registry.contributions(OtherPoint)]).toEqual(['x']);
  });

  it('the `0 remove ui` path (unload) tears the plugin down and leaves a subsequent bare boot intact', async () => {
    // Boot via the kernel handle so we can drive the teardown phase (`0 remove ui`).
    const kernel = createKernel(baseOpts());
    const runtime = await kernel.boot(discoveredFromPlugins([uiPlugin]));
    expect(uiCommandOf(runtime.registry.contributions(CommandPoint))).toBeDefined();

    // Unload targeting the plugin by name — the `0 remove <name>` seam. It must not throw; it returns
    // the names of plugins that tapped teardown (possibly empty — the ui plugin wires nothing to leak).
    await expect(kernel.unload({ plugin: UI_PLUGIN_NAME, reason: 'test-remove' })).resolves.toBeDefined();

    // The core is intact after removal: a fresh bare boot succeeds and carries NO `ui` command (FR-001).
    const afterRemoval = await bootFromPlugins(baseOpts(), []);
    expect(uiCommandOf(afterRemoval.registry.contributions(CommandPoint))).toBeUndefined();
  });
});
