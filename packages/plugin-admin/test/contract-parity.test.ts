/**
 * Contract parity (053 T034): the src surface stays structurally compatible with the vendored
 * contracts (`contracts/installed-plugin.ts`, `contracts/plugin-admin.ts`) and with
 * @ever-zero/kernel's real shapes.
 *
 * TYPE-level compatibility is exercised where it bites at runtime; the load-bearing RUNTIME
 * invariants pinned here:
 *   - `PLUGIN_OPTIONS_PATH` emits the contract's canonical dot-path;
 *   - `PluginAdminProviderRef` carries the contract's token id;
 *   - the local provider exposes the full contract surface (`list`/`enable`/`disable`/`configure`);
 *   - a descriptor built by the shared assembly carries EVERY FR-013 contract field;
 *   - the kernel's REAL `Selection` satisfies the enumerator's `SelectionView` (the structural
 *     bridge both the CLI and the platform rely on).
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Selection } from '@ever-zero/kernel';
import {
  createLocalPluginAdmin,
  describeDiscoveredPlugins,
  PLUGIN_OPTIONS_PATH,
  PluginAdminProviderRef,
  selectionFromDoc,
  type InstalledPlugin,
  type SelectionView,
} from '../src/index.js';

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe('contract parity (053 T034)', () => {
  it('PLUGIN_OPTIONS_PATH and the token id match the contract verbatim', () => {
    expect(PLUGIN_OPTIONS_PATH('@ever-zero/x')).toBe('plugins.@ever-zero/x.options');
    expect(PluginAdminProviderRef.id).toBe('ever.plugin-admin');
  });

  it('the local provider exposes the full PluginAdminProvider surface', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ever-053-parity-'));
    tempDirs.push(dir);
    const admin = createLocalPluginAdmin({ root: dir });
    for (const member of ['list', 'enable', 'disable', 'configure', 'listSnapshot'] as const) {
      expect(typeof admin[member]).toBe('function');
    }
  });

  it('a descriptor carries every FR-013 contract field (I4 — inference fills the optionals)', () => {
    const [descriptor] = describeDiscoveredPlugins(
      [{ name: '@ever-zero/git-github', manifest: { name: '@ever-zero/git-github' } }],
      { selection: selectionFromDoc({ git: 'github' }) },
    ) as [InstalledPlugin];
    expect(descriptor).toMatchObject({
      name: '@ever-zero/git-github',
      manifest: { name: '@ever-zero/git-github' },
      category: 'git',
      kind: 'provider',
      enabled: true,
      selectedForLayers: ['git'],
      selectionKey: 'git',
      provides: [],
      contributes: [],
      staticOnly: true,
    });
    expect(descriptor.needs).toMatchObject({ network: [], filesystem: [], secrets: [], legs: {} });
    expect(descriptor.secretDescriptors).toEqual([]);
  });

  it("the kernel's REAL Selection satisfies the enumerator's SelectionView structurally", () => {
    const selection: SelectionView = new Selection({
      providers: { git: 'github' },
      extensions: ['graphql'],
      secrets: { github: 'env:GITHUB_TOKEN' },
    });
    expect(selection.selectedFor('git')).toBe('github');
    expect(selection.selectedProviders()).toEqual([['git', 'github']]);
    expect(selection.isExtensionEnabledForPlugin('@ever-zero/proto-graphql')).toBe(true);
    expect(selection.hasExtensionSelection()).toBe(true);
    expect(selection.secretNames()).toEqual(['github']);
  });
});
