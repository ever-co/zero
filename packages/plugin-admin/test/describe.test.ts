/**
 * describeProjectPlugins (053 T008; FR-001/FR-002/FR-003/FR-013/FR-030; invariants I1/I2/I9).
 *
 *  (a) the census lists EVERY fixture plugin WITHOUT importing any module — the git-github
 *      fixture's index.js THROWS on import (the no-exec proof, §73.2);
 *  (b) `enabled`/`selectedForLayers` derive from `Selection` + the registry — NEVER from the
 *      descriptive `plugins:` array (deploy-cloudflare is listed in `plugins:` but unselected);
 *  (c) descriptors are `staticOnly` with no ResolvedRuntime, and resolution-ENRICHED (provides/
 *      grant/degraded) when one is supplied — a staticOnly census never drives exclusion.
 */

import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  describeProjectPlugins,
  describeProjectPluginsSync,
  readEverYmlSync,
  selectionFromDoc,
  type ResolvedRuntimeView,
} from '../src/index.js';

const FIXTURE = join(fileURLToPath(new URL('./fixtures', import.meta.url)), 'project');
const tempDirs: string[] = [];

/** Materialize the fixture project (its `modules/` become a real `node_modules/`). */
function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'ever-053-describe-'));
  tempDirs.push(root);
  cpSync(join(FIXTURE, 'ever.yml'), join(root, 'ever.yml'));
  cpSync(join(FIXTURE, 'modules'), join(root, 'node_modules'), { recursive: true });
  return root;
}

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe('describeProjectPlugins (053 FR-001..003, FR-030)', () => {
  it('lists every plugin from manifests alone — the throw-on-import fixture included (I1)', async () => {
    const root = makeProject();
    const selection = selectionFromDoc(readEverYmlSync(root));
    const plugins = await describeProjectPlugins({ root, selection });
    const names = plugins.map((p) => p.name).sort();
    expect(names).toEqual([
      '@ever-zero/catalog',
      '@ever-zero/deploy-cloudflare',
      '@ever-zero/git-github',
      '@ever-zero/proto-graphql',
      '@ever-zero/proto-mcp-apps',
    ]);
    // The census reached here WITHOUT executing @ever-zero/git-github's throwing module (§73.2).
  });

  it('derives enabled from Selection, never from the plugins: array (I2)', async () => {
    const root = makeProject();
    const doc = readEverYmlSync(root);
    const selection = selectionFromDoc(doc);
    const plugins = await describeProjectPlugins({ root, selection });
    const byName = new Map(plugins.map((p) => [p.name, p]));

    // git: github selects the git-github provider — code-only manifest, still classified provider.
    const git = byName.get('@ever-zero/git-github')!;
    expect(git.kind).toBe('provider');
    expect(git.enabled).toBe(true);
    expect(git.selectedForLayers).toEqual(['git']);
    expect(git.selectionKey).toBe('git');

    // deploy-cloudflare IS in `plugins:` (installed) but NO deploy: selection exists ⇒ disabled.
    const deploy = byName.get('@ever-zero/deploy-cloudflare')!;
    expect(deploy.enabled).toBe(false);
    expect(deploy.selectedForLayers).toEqual([]);
    // canonical needs reconcile its alias-shaped declaration (network/filesystem).
    expect(deploy.needs.network).toEqual(['api.cloudflare.com']);
    expect(deploy.needs.filesystem).toEqual([{ path: '.ever/output/cloudflare', mode: 'rw' }]);
    expect(deploy.needs.secrets).toEqual(['CF_API_TOKEN']);

    // extensions: [graphql] narrows the gate: proto-graphql in, proto-mcp-apps out.
    expect(byName.get('@ever-zero/proto-graphql')!.enabled).toBe(true);
    expect(byName.get('@ever-zero/proto-graphql')!.selectedForLayers).toEqual(['extensions']);
    expect(byName.get('@ever-zero/proto-mcp-apps')!.enabled).toBe(false);

    // catalog: truly-unrecognizable empty manifest ⇒ library, no selectionKey, never enabled (I5).
    const catalog = byName.get('@ever-zero/catalog')!;
    expect(catalog.kind).toBe('library');
    expect(catalog.selectionKey).toBeUndefined();
    expect(catalog.enabled).toBe(false);
  });

  it('marks staticOnly without a ResolvedRuntime and enriches with one (I9, FR-030)', async () => {
    const root = makeProject();
    const selection = selectionFromDoc(readEverYmlSync(root));

    const staticCensus = await describeProjectPlugins({ root, selection });
    expect(staticCensus.every((p) => p.staticOnly)).toBe(true);
    expect(staticCensus.find((p) => p.name === '@ever-zero/git-github')!.provides).toEqual([]);
    expect(staticCensus.find((p) => p.name === '@ever-zero/git-github')!.grant).toBeUndefined();

    const resolved: ResolvedRuntimeView = {
      registry: { boundIds: () => ['ever.git'] },
      grants: new Map([
        ['@ever-zero/git-github', { net: ['github.com'], fs: [], secrets: ['GITHUB_TOKEN'] }],
      ]),
      degraded: ['@ever-zero/deploy-cloudflare'],
    };
    const enriched = await describeProjectPlugins({ root, selection, resolved });
    const git = enriched.find((p) => p.name === '@ever-zero/git-github')!;
    expect(git.staticOnly).toBe(false);
    // The code-declared provide is resolution-enriched from the bound registry (census GAP 3).
    expect(git.provides).toContain('ever.git');
    expect(git.grant).toEqual({ net: ['github.com'], fs: [], secrets: ['GITHUB_TOKEN'] });
    const deploy = enriched.find((p) => p.name === '@ever-zero/deploy-cloudflare')!;
    expect(deploy.degraded).toMatch(/contained at boot/);
  });

  it('the sync twin over the same assembly agrees with the async census', async () => {
    const root = makeProject();
    const selection = selectionFromDoc(readEverYmlSync(root));
    const [asyncCensus, syncCensus] = [
      await describeProjectPlugins({ root, selection }),
      describeProjectPluginsSync({ root, selection }),
    ];
    expect(syncCensus.map((p) => [p.name, p.kind, p.enabled])).toEqual(
      asyncCensus.map((p) => [p.name, p.kind, p.enabled]),
    );
  });

  it('a fresh project (no node_modules) yields an honest [] (FR-026)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ever-053-fresh-'));
    tempDirs.push(root);
    const selection = selectionFromDoc({});
    expect(await describeProjectPlugins({ root, selection })).toEqual([]);
    expect(describeProjectPluginsSync({ root, selection })).toEqual([]);
  });
});
