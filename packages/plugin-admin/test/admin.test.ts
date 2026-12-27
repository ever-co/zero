/**
 * createLocalPluginAdmin — the write API (053 T010/T011/T012; FR-005..FR-009, FR-014/FR-015,
 * FR-020; §32; §70.4; invariants I3/I4/I5/I6/I7/I10).
 *
 *  - enable(provider) writes the layer key and REPLACES the prior winner (one wins, reported);
 *  - enable(extension) ADDS to `extensions:` leaving others intact; library/docs are refused;
 *  - disable removes activation but NOT the package (deactivate ≠ uninstall);
 *  - configure validates against configSchema BEFORE writing (invalid ⇒ typed error, nothing
 *    persisted), flags a schemaless write, and REJECTS a secret-shaped value;
 *  - every write returns restart.reboot === true (no hot-toggle, §75.3).
 */

import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createLocalPluginAdmin,
  isPluginAdminError,
  pluginOptionsFromEverYml,
  pluginsListOf,
  readEverYmlSync,
  restartRequirement,
  type PluginAdminError,
} from '../src/index.js';

const FIXTURE = join(fileURLToPath(new URL('./fixtures', import.meta.url)), 'project');
const tempDirs: string[] = [];

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'ever-053-admin-'));
  tempDirs.push(root);
  cpSync(join(FIXTURE, 'ever.yml'), join(root, 'ever.yml'));
  cpSync(join(FIXTURE, 'modules'), join(root, 'node_modules'), { recursive: true });
  return root;
}

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

async function expectAdminError(run: Promise<unknown>): Promise<PluginAdminError> {
  try {
    await run;
  } catch (err) {
    if (isPluginAdminError(err)) return err;
    throw err;
  }
  throw new Error('expected a PluginAdminError, but the op succeeded');
}

describe('enable/disable (053 FR-005/FR-006/FR-014)', () => {
  it('provider enable is single-select: the prior winner is replaced and reported (I3)', async () => {
    const root = makeProject();
    const admin = createLocalPluginAdmin({ root });
    // Seed a different winner for the git layer, then flip it.
    const seeded = { ...readEverYmlSync(root), git: 'gitlab' };
    const { writeEverYml } = await import('../src/index.js');
    await writeEverYml(root, seeded);

    const result = await admin.enable('@ever-zero/git-github');
    expect(result.replacedWinner).toBe('gitlab');
    expect(result.restart.reboot).toBe(true);
    const doc = readEverYmlSync(root);
    expect(doc.git).toBe('github'); // exactly one provider wins per layer (§32).
  });

  it('extension enable ACCUMULATES, leaving other enabled extensions intact (§32)', async () => {
    const root = makeProject();
    const admin = createLocalPluginAdmin({ root });
    const result = await admin.enable('@ever-zero/proto-mcp-apps');
    expect(result.restart.reboot).toBe(true);
    const doc = readEverYmlSync(root);
    expect(doc.extensions).toEqual(['graphql', 'apps']); // graphql untouched, token added.
  });

  it('refuses to enable a library package (FR-022)', async () => {
    const root = makeProject();
    const admin = createLocalPluginAdmin({ root });
    const err = await expectAdminError(admin.enable('@ever-zero/catalog'));
    expect(err.reason).toBe('not-selectable');
  });

  it('unknown plugin ⇒ a typed unknown-plugin error (enable ≠ install)', async () => {
    const root = makeProject();
    const admin = createLocalPluginAdmin({ root });
    const err = await expectAdminError(admin.enable('@ever-zero/not-installed'));
    expect(err.reason).toBe('unknown-plugin');
  });

  it('disable clears activation but NEVER the installed list (deactivate ≠ uninstall, I4)', async () => {
    const root = makeProject();
    const admin = createLocalPluginAdmin({ root });
    const before = pluginsListOf(readEverYmlSync(root));

    const provider = await admin.disable('@ever-zero/git-github');
    expect(provider.restart.reboot).toBe(true);
    const afterProvider = readEverYmlSync(root);
    expect(afterProvider.git).toBeUndefined(); // the layer winner is cleared…
    expect(pluginsListOf(afterProvider)).toEqual(before); // …the package stays installed.

    await admin.disable('@ever-zero/proto-graphql');
    const afterExtension = readEverYmlSync(root);
    expect(afterExtension.extensions).toEqual([]); // its token removed, nothing else touched.
    expect(pluginsListOf(afterExtension)).toEqual(before);
  });
});

describe('configure (053 FR-007/FR-008; invariants I5/I6)', () => {
  it('validates against configSchema BEFORE writing — invalid options persist NOTHING', async () => {
    const root = makeProject();
    const admin = createLocalPluginAdmin({ root });
    const before = readEverYmlSync(root);
    const err = await expectAdminError(
      admin.configure('@ever-zero/proto-mcp-apps', { port: 'not-a-number' }),
    );
    expect(err.reason).toBe('invalid-options');
    expect(err.issues!.length).toBeGreaterThan(0);
    expect(readEverYmlSync(root)).toEqual(before); // nothing was written (I5).
  });

  it('writes valid options to the canonical plugins.<name>.options block + bridges them', async () => {
    const root = makeProject();
    const admin = createLocalPluginAdmin({ root });
    const before = pluginsListOf(readEverYmlSync(root));
    const result = await admin.configure('@ever-zero/proto-mcp-apps', { port: 8080, label: 'apps' });
    expect(result.changed).toMatch(/validated against/);
    const doc = readEverYmlSync(root);
    // The array installed-list converted to the map form, names preserved (one reader).
    expect(pluginsListOf(doc)).toEqual(before);
    // The GENERIC options bridge threads the block into pluginOptions (FR-009, I8).
    const bridged = pluginOptionsFromEverYml(doc);
    expect(bridged).toEqual({ '@ever-zero/proto-mcp-apps': { port: 8080, label: 'apps' } });
    // The descriptor is NOT flagged unvalidated (a schema validated it).
    const plugins = await admin.list();
    expect(plugins.find((p) => p.name === '@ever-zero/proto-mcp-apps')!.unvalidated).toBeUndefined();
  });

  it('a schemaless plugin writes + flags unvalidated (the accept-and-flag shipped default)', async () => {
    const root = makeProject();
    const admin = createLocalPluginAdmin({ root });
    const result = await admin.configure('@ever-zero/git-github', { defaultBranch: 'main' });
    expect(result.changed).toMatch(/UNVALIDATED/);
    const plugins = await admin.list();
    expect(plugins.find((p) => p.name === '@ever-zero/git-github')!.unvalidated).toBe(true);
  });

  it('REJECTS a secret-shaped option value — secrets bind by NAME only (I6, NFR-002)', async () => {
    const root = makeProject();
    const admin = createLocalPluginAdmin({ root });
    const before = readEverYmlSync(root);
    const err = await expectAdminError(
      admin.configure('@ever-zero/git-github', {
        token: 'ghp_9aB8cD7eF6gH5iJ4kL3mN2oP1qR0sT9uV8wX7yZ6aB5cD4eF3gH2iJ1kL0m',
      }),
    );
    expect(err.reason).toBe('secret-value-rejected');
    expect(readEverYmlSync(root)).toEqual(before);
  });
});

describe('RestartRequirement (053 T012; FR-020/NFR-004, §75.3)', () => {
  it('reboot is ALWAYS required; rebake only for a render-affecting layer', () => {
    const git = restartRequirement({ op: 'enable', plugin: '@ever-zero/git-github', layer: 'git' });
    expect(git.reboot).toBe(true);
    expect(git.rebake).toBe(false);
    const runtime = restartRequirement({ op: 'enable', plugin: '@ever-zero/plugin-runtime-eve', layer: 'runtime' });
    expect(runtime.reboot).toBe(true);
    expect(runtime.rebake).toBe(true);
    expect(runtime.reason).toMatch(/no hot-toggle/);
  });

  it('the sync snapshot mirrors list() over the same shared assembly (FR-028)', async () => {
    const root = makeProject();
    const admin = createLocalPluginAdmin({ root });
    const [async_, sync_] = [await admin.list(), admin.listSnapshot()];
    expect(sync_.map((p) => [p.name, p.enabled])).toEqual(async_.map((p) => [p.name, p.enabled]));
  });
});
