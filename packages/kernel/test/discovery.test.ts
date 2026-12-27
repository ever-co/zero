/**
 * Plugin discovery over the filesystem (FR-011, FR-012, FR-013, acceptance #6).
 *
 * Discovery reads node_modules and parses each `ever` manifest WITHOUT importing
 * the plugin module. We write a throwaway node_modules tree under the OS tmp dir
 * (the only filesystem writes, cleaned up after), and inject `importPackage` so
 * load() returns an in-memory plugin — no real dynamic import.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  discoverPlugins,
  discoveredFromPlugins,
  type EverPlugin,
  type EverManifest,
} from '../src/index.js';

let root: string;

async function writePkg(dir: string, pkg: Record<string, unknown>): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), JSON.stringify(pkg), 'utf8');
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ever-kernel-disc-'));
  const nm = join(root, 'node_modules');

  // A scoped ever plugin with a full manifest.
  await writePkg(join(nm, '@ever-zero', 'git-github'), {
    name: '@ever-zero/git-github',
    ever: {
      provides: ['ever.git.provider'],
      needs: { net: ['api.github.com'], secrets: ['GITHUB_TOKEN'] },
    },
  });

  // A non-scoped ever plugin.
  await writePkg(join(nm, 'ever-plugin-acme'), {
    name: 'ever-plugin-acme',
    ever: { contributes: ['ever.protocol'] },
  });

  // A non-plugin package (wrong name) — must be ignored.
  await writePkg(join(nm, 'lodash'), { name: 'lodash' });

  // An ever-named package WITHOUT an ever manifest — must be skipped.
  await writePkg(join(nm, 'ever-plugin-empty'), { name: 'ever-plugin-empty' });

  // A package under another scope — must be ignored.
  await writePkg(join(nm, '@other', 'plugin-x'), {
    name: '@other/plugin-x',
    ever: { provides: ['x'] },
  });
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('discoverPlugins (FR-011, FR-012, acceptance #6)', () => {
  it('finds only ever-named packages that carry an ever manifest', async () => {
    const importPackage = vi.fn(async () => ({ name: 'unused' }) as EverPlugin);
    const found = await discoverPlugins({ root, importPackage });

    const names = found.map((f) => f.name).sort();
    expect(names).toEqual(['@ever-zero/git-github', 'ever-plugin-acme']);
    // discovery never imported any plugin module — load() is lazy.
    expect(importPackage).not.toHaveBeenCalled();
  });

  it('reads each manifest statically (provides/needs) without executing the plugin', async () => {
    const found = await discoverPlugins({ root, importPackage: async () => ({ name: 'x' }) });
    const gh = found.find((f) => f.name === '@ever-zero/git-github');
    expect(gh?.manifest).toEqual<EverManifest>({
      name: '@ever-zero/git-github',
      provides: ['ever.git.provider'],
      needs: { net: ['api.github.com'], secrets: ['GITHUB_TOKEN'] },
    });
  });

  it('load() lazily invokes the injected importer only on demand (FR-013 install seam)', async () => {
    const plugin: EverPlugin = { name: '@ever-zero/git-github' };
    const importPackage = vi.fn(async () => plugin);
    const found = await discoverPlugins({ root, importPackage });
    const gh = found.find((f) => f.name === '@ever-zero/git-github')!;

    expect(importPackage).not.toHaveBeenCalled();
    const loaded = await gh.load();
    expect(loaded).toBe(plugin);
    expect(importPackage).toHaveBeenCalledTimes(1);
  });

  it('returns an empty list when node_modules is absent (fresh project)', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'ever-kernel-empty-'));
    try {
      expect(await discoverPlugins({ root: empty })).toEqual([]);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });
});

describe('discoveredFromPlugins (programmatic / test seam)', () => {
  it('wraps plugins with a synthetic manifest and a direct load()', async () => {
    const ref = { id: 'ever.git.provider' };
    const plugin: EverPlugin = {
      name: '@ever-zero/git-github',
      provides: [{ ref, impl: { host: 'gh' } }],
    };
    const [d] = discoveredFromPlugins([plugin]);
    expect(d.name).toBe('@ever-zero/git-github');
    expect(d.manifest.provides).toEqual(['ever.git.provider']);
    await expect(d.load()).resolves.toBe(plugin);
  });
});
