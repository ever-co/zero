/**
 * 053 contributed /plugins page + creds-free default provider (T016; FR-024/FR-026/FR-027/
 * FR-028/FR-029; 048 FR-004/FR-024/FR-032/FR-033).
 *
 *  • the Plugins `DashboardPage`s are CONTRIBUTED through the ever-048 `UiSurfacePoint` from
 *    plugin.ts's `register(reg)` (a `UiSurfaceContribution { plugin, pages }`), folded into the
 *    registry AFTER the built-ins, with route `/plugins` + the `/plugins/<name>` pattern,
 *    `tier: 'cached'`, and `nav: { group: 'Project', label: 'Plugins' }` (FR-027);
 *  • under `serve()` the page ROUTES, its nav chrome is COMPOSED (048 FR-033), and
 *    `GET /_ever/api/v1/pages` LISTS it with its plugin attribution (048 FR-024);
 *  • the page resolves ITS provider through 048's `PageContext.resolve(PluginAdminProviderRef)` /
 *    `PageDataResolver` seam (FR-029) — the CREDS-FREE local default (`createLocalPluginAdmin`,
 *    bound as `provides[PluginAdminProviderRef]`, FR-028) renders the REAL census over a fixture
 *    project, and an UNBOUND ref renders the `table.emptyText` HONEST EMPTY STATE — never a hard
 *    "not provisioned" error (FR-026, 048 FR-032).
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { UiSurfacePoint } from '@ever-zero/plugin';
import { createLocalPluginAdmin, PluginAdminProviderRef } from '@ever-zero/plugin-admin';

import uiPlugin from '../src/plugin.js';
import { UI_MANIFEST } from '../src/manifest.js';
import {
  pluginDetailPage,
  pluginsPage,
  pluginsSurfaceContribution,
} from '../src/surface/plugins-page.js';
import { PLUGINS_EMPTY_TEXT } from '../src/render/render-plugins.js';
import { builtInRegistry } from '../src/render/built-in-pages.js';
import { foldContributions } from '../src/render/page-registry.js';
import { serve } from '../src/server/serve.js';
import type { ServerBinding } from '../src/server/serve.js';
import { walkNodes } from '../src/render/kit/catalog.js';
import type { DashboardNode, NavNode, TableNode } from '../src/render/kit/catalog.js';
import type { RenderedView } from '../src/render/render-dashboard.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';

const FIXTURE_WORKSPACE = join(fileURLToPath(new URL('../fixtures', import.meta.url)), 'ever-workspace');
const fixtureWorkspace = (root = FIXTURE_WORKSPACE): ResolvedWorkspace => ({
  root,
  configPath: `${root}/ever.yml`,
  projectsDir: `${root}/projects`,
  stateDir: `${root}/.ever`,
});
const fakeBinding: ServerBinding = {
  listen: async () => {},
  close: async () => {},
  socketBase: (port) => `ws://127.0.0.1:${port}`,
};

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** Materialize a REAL fixture project on disk (ever.yml + node_modules manifests, no exec). */
function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'ever-053-page-'));
  tempDirs.push(root);
  writeFileSync(
    join(root, 'ever.yml'),
    'plugins:\n  - "@ever-zero/git-github"\n  - "@ever-zero/proto-graphql"\ngit: github\nextensions:\n  - graphql\n',
    'utf8',
  );
  const write = (name: string, ever: Record<string, unknown>): void => {
    const dir = join(root, 'node_modules', '@ever-zero', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: `@ever-zero/${name}`, version: '0.0.0', type: 'module', main: './index.js', ever }),
      'utf8',
    );
    // The module THROWS on import — the census must never execute it (§73.2).
    writeFileSync(join(dir, 'index.js'), 'throw new Error("executed during census");', 'utf8');
  };
  write('git-github', {});
  write('proto-graphql', {});
  return root;
}

const findKind = <T extends DashboardNode>(view: RenderedView, kind: string): T[] => {
  const found: T[] = [];
  walkNodes(view.nodes, (n) => {
    if (n.kind === kind) found.push(n as T);
  });
  return found;
};

describe('the contribution shape (FR-027)', () => {
  it('carries the spec descriptor: /plugins + the /plugins/<name> pattern, cached tier, Project nav', () => {
    expect(pluginsSurfaceContribution.plugin).toBe('@ever-zero/plugin-ui');
    expect(pluginsSurfaceContribution.pages).toEqual([pluginsPage, pluginDetailPage]);
    expect(pluginsPage.id).toBe('plugins');
    expect(pluginsPage.route).toBe('/plugins');
    expect(pluginsPage.tier).toBe('cached');
    expect(pluginsPage.nav).toEqual({ group: 'Project', label: 'Plugins' });
    expect((pluginDetailPage.route as { pattern: RegExp }).pattern.test('/plugins/%40ever-zero%2Fgit-github')).toBe(true);
  });

  it('plugin.ts CONTRIBUTES it via the kernel UiSurfacePoint and BINDS the creds-free default (FR-028)', () => {
    const added: Array<{ pointId: string; item: unknown }> = [];
    const reg = {
      get: (point: { id: string }) => ({ add: (item: unknown) => void added.push({ pointId: point.id, item }) }),
    };
    uiPlugin.register!(reg as never);
    expect(added.some((a) => a.pointId === UiSurfacePoint.id && a.item === pluginsSurfaceContribution)).toBe(true);
    // provides[PluginAdminProviderRef] = the creds-free local default factory.
    const binding = uiPlugin.provides?.find((p) => p.ref.id === PluginAdminProviderRef.id);
    expect(binding).toBeDefined();
    const dir = mkdtempSync(join(tmpdir(), 'ever-053-bind-'));
    tempDirs.push(dir);
    const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(dir);
    try {
      const provider = (binding!.impl as () => unknown)();
      expect(typeof (provider as { list: unknown }).list).toBe('function');
      expect(typeof (provider as { listSnapshot: unknown }).listSnapshot).toBe('function');
      // A fresh project lists [] honestly — never a "not provisioned" throw (FR-028).
      expect((provider as { listSnapshot(): unknown[] }).listSnapshot()).toEqual([]);
    } finally {
      cwdSpy.mockRestore();
    }
    // The manifest declares the provided token (pre-boot reasoning, §73.2).
    expect(UI_MANIFEST.provides).toContain('ever.plugin-admin');
  });

  it('folds AFTER the built-ins — a contribution can never shadow them (048 FR-004/FR-006)', () => {
    const registry = builtInRegistry({
      getWorkspace: () => ({ config: { team: 'acme' }, team: { members: [] }, projects: [], state: { files: {} } }),
      socketUrlFor: () => 'ws://127.0.0.1:0/console/x',
    });
    const result = foldContributions(registry, [pluginsSurfaceContribution]);
    expect(result.added).toBe(2);
    expect(result.rejected).toEqual([]);
    expect(registry.pages().map((p) => p.id)).toEqual(['projects', 'settings', 'project', 'plugins', 'plugin-detail']);
    expect(registry.match('/plugins')?.page.id).toBe('plugins');
    expect(registry.match('/plugins/%40ever-zero%2Fgit-github')?.page.id).toBe('plugin-detail');
    expect(registry.match('/plugins/%40ever-zero%2Fgit-github')?.param).toBe('@ever-zero/git-github');
  });
});

describe('the served surface (FR-026/FR-028/FR-029; 048 FR-024/FR-032/FR-033)', () => {
  async function servedWith(providerBindings?: Record<string, unknown>) {
    return serve({
      workspace: fixtureWorkspace(),
      binding: fakeBinding,
      spawner: { spawn: vi.fn() },
      surfaceContributions: [pluginsSurfaceContribution],
      ...(providerBindings ? { providerBindings } : {}),
    });
  }

  it('with the creds-free default BOUND, /plugins renders the REAL census via ctx.resolve (FR-029)', async () => {
    const root = makeProject();
    const provider = createLocalPluginAdmin({ root });
    const dash = await servedWith({ [PluginAdminProviderRef.id]: provider });

    const view = dash.view('/plugins');
    const tables = findKind<TableNode>(view, 'table');
    const rows = tables.flatMap((t) => t.rows);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: '@ever-zero/git-github', kind: 'provider', enabled: true, layer: 'git' }),
        expect.objectContaining({ name: '@ever-zero/proto-graphql', kind: 'extension', enabled: true }),
      ]),
    );
    // The nav chrome region is composed with the contributed Plugins item (048 FR-033).
    const [nav] = findKind<NavNode>(view, 'nav');
    expect(nav!.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ href: '/plugins', label: 'Plugins', group: 'Project', active: true }),
      ]),
    );
    // The detail pattern route resolves too (NFR-010) — percent-decoded to the plugin name.
    const detail = dash.view(`/plugins/${encodeURIComponent('@ever-zero/git-github')}`);
    expect(detail.title).toBe('@ever-zero/git-github');
    expect(findKind(detail, 'status-badge')).toHaveLength(1);
    await dash.stop();
  });

  it('with the ref UNBOUND, the page renders the HONEST EMPTY STATE — never "not provisioned" (FR-026)', async () => {
    const dash = await servedWith(); // no providerBindings at all — every ref unresolved.
    const view = dash.view('/plugins');
    const [table] = findKind<TableNode>(view, 'table');
    expect(table!.rows).toEqual([]);
    expect(table!.emptyText).toBe(PLUGINS_EMPTY_TEXT);
    walkNodes(view.nodes, (n) => {
      if (n.kind === 'alert') {
        expect((n as { title: string }).title.toLowerCase()).not.toContain('not provisioned');
      }
    });
    await dash.stop();
  });

  it('GET /_ever/api/v1/pages LISTS the contributed pages with plugin attribution (048 FR-024)', async () => {
    const { handleApiRequest } = await import('../src/server/api.js');
    const { ALLOW_ALL_SCOPE } = await import('../src/server/authorize.js');
    const { CATALOG } = await import('../src/render/kit/catalog.js');
    const registry = builtInRegistry({
      getWorkspace: () => ({ config: { team: 'acme' }, team: { members: [] }, projects: [], state: { files: {} } }),
      socketUrlFor: () => 'ws://127.0.0.1:0/console/x',
    });
    foldContributions(registry, [pluginsSurfaceContribution]);
    const res = handleApiRequest('/_ever/api/v1/pages', new URLSearchParams(), {
      registry,
      view: (route) => ({ route, title: 'x', tier: 'cached', nodes: [] }) as unknown as RenderedView,
      kitVersion: CATALOG.version,
      scope: ALLOW_ALL_SCOPE,
    });
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body) as {
      data: { pages: Array<{ id: string; plugin: string; nav?: unknown; route: unknown }> };
    };
    const plugins = body.data.pages.find((p) => p.id === 'plugins');
    expect(plugins).toMatchObject({
      route: '/plugins',
      nav: { group: 'Project', label: 'Plugins' },
      plugin: '@ever-zero/plugin-ui',
    });
    expect(body.data.pages.some((p) => p.id === 'plugin-detail')).toBe(true);
  });
});
