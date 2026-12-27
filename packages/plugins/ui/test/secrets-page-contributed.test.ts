/**
 * 051 "Ever Zero Secrets" page CONTRIBUTION (T017a; FR-019; 048 FR-003/004/006/024/033):
 *  • contributed through the kernel's `UiSurfacePoint` from plugin.ts's `register(reg)` as
 *    `{ plugin: '@ever-zero/plugin-ui', pages: [secretsPage] }`, folded AFTER the built-ins;
 *  • under `serve()` the registry ROUTES `/secrets`, the nav chrome region composes the
 *    `Project → Ever Zero Secrets` item (048 FR-033);
 *  • `GET /_ever/api/v1/pages` LISTS it with its plugin attribution (048 FR-024).
 */

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import { UiSurfacePoint } from '@ever-zero/plugin';

import uiPlugin from '../src/plugin.js';
import { secretsPage, secretsSurfaceContribution } from '../src/render/secrets-page.js';
import { SECRETS_ROUTE, SECRETS_TITLE } from '../src/render/render-secrets.js';
import { builtInRegistry, PROJECT_ROUTE_PATTERN } from '../src/render/built-in-pages.js';
import { foldContributions } from '../src/render/page-registry.js';
import { serve } from '../src/server/serve.js';
import type { ServerBinding } from '../src/server/serve.js';
import { handleApiRequest } from '../src/server/api.js';
import type { PagesResponse } from '../src/server/api.js';
import { ALLOW_ALL_SCOPE } from '../src/server/authorize.js';
import { CATALOG, walkNodes } from '../src/render/kit/catalog.js';
import type { DashboardNode, NavNode } from '../src/render/kit/catalog.js';
import type { RenderedView } from '../src/render/render-dashboard.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';

const FIXTURE_WORKSPACE = join(fileURLToPath(new URL('../fixtures', import.meta.url)), 'ever-workspace');
const fixtureWorkspace = (): ResolvedWorkspace => ({
  root: FIXTURE_WORKSPACE,
  configPath: `${FIXTURE_WORKSPACE}/ever.yml`,
  projectsDir: `${FIXTURE_WORKSPACE}/projects`,
  stateDir: `${FIXTURE_WORKSPACE}/.ever`,
});
const fakeBinding: ServerBinding = {
  listen: async () => {},
  close: async () => {},
  socketBase: (port) => `ws://127.0.0.1:${port}`,
};

const findKind = <T extends DashboardNode>(view: RenderedView, kind: string): T[] => {
  const found: T[] = [];
  walkNodes(view.nodes, (n) => {
    if (n.kind === kind) found.push(n as T);
  });
  return found;
};

describe('the contribution shape (FR-019)', () => {
  it('carries the spec descriptor: /secrets, cached tier, nav { Project, Ever Zero Secrets }', () => {
    expect(secretsSurfaceContribution.plugin).toBe('@ever-zero/plugin-ui');
    expect(secretsSurfaceContribution.pages).toEqual([secretsPage]);
    expect(secretsPage.id).toBe('secrets');
    expect(secretsPage.route).toBe(SECRETS_ROUTE);
    expect(secretsPage.tier).toBe('cached');
    expect(secretsPage.nav).toEqual({ group: 'Project', label: SECRETS_TITLE });
  });

  it('plugin.ts CONTRIBUTES it via the kernel UiSurfacePoint from register(reg)', () => {
    const added: Array<{ pointId: string; item: unknown }> = [];
    const reg = {
      get: (point: { id: string }) => ({
        add: (item: unknown) => void added.push({ pointId: point.id, item }),
      }),
    };
    uiPlugin.register!(reg as never);
    expect(
      added.some((a) => a.pointId === UiSurfacePoint.id && a.item === secretsSurfaceContribution),
    ).toBe(true);
  });

  it('folds AFTER the built-ins — never shadowing them (048 FR-004/FR-006)', () => {
    const registry = builtInRegistry({
      getWorkspace: () => ({ config: { team: 'acme' }, team: { members: [] }, projects: [], state: { files: {} } }),
      socketUrlFor: () => 'ws://127.0.0.1:0/console/x',
    });
    const result = foldContributions(registry, [secretsSurfaceContribution]);
    expect(result.added).toBe(1);
    expect(result.rejected).toEqual([]);
    const ids = registry.pages().map((p) => p.id);
    expect(ids.indexOf('secrets')).toBeGreaterThan(ids.indexOf('projects'));
    expect(registry.match(SECRETS_ROUTE)?.page.id).toBe('secrets');
    expect(registry.match('/projects/acme-careers')?.page.id).toBe('project');
    expect(PROJECT_ROUTE_PATTERN.test(SECRETS_ROUTE)).toBe(false);
  });
});

describe('the served surface (FR-019; 048 FR-024/FR-033)', () => {
  it('under serve() the page ROUTES and the nav chrome composes Project → Ever Zero Secrets', async () => {
    const dash = await serve({
      workspace: fixtureWorkspace(),
      binding: fakeBinding,
      spawner: { spawn: vi.fn() },
      surfaceContributions: [secretsSurfaceContribution],
    });
    const view = dash.view(SECRETS_ROUTE);
    expect(view.title).toBe(SECRETS_TITLE);
    const [nav] = findKind<NavNode>(view, 'nav');
    expect(nav!.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          href: SECRETS_ROUTE,
          label: SECRETS_TITLE,
          group: 'Project',
          active: true,
        }),
      ]),
    );
    await dash.stop();
  });

  it('GET /_ever/api/v1/pages LISTS it with its plugin attribution (048 FR-024)', () => {
    const registry = builtInRegistry({
      getWorkspace: () => ({ config: { team: 'acme' }, team: { members: [] }, projects: [], state: { files: {} } }),
      socketUrlFor: () => 'ws://127.0.0.1:0/console/x',
    });
    foldContributions(registry, [secretsSurfaceContribution]);
    const res = handleApiRequest('/_ever/api/v1/pages', new URLSearchParams(), {
      registry,
      view: (route) => ({ route, title: 'x', tier: 'cached', nodes: [] }) as unknown as RenderedView,
      kitVersion: CATALOG.version,
      scope: ALLOW_ALL_SCOPE,
    });
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body) as { data: PagesResponse };
    expect(body.data.pages.find((p) => p.id === 'secrets')).toMatchObject({
      route: SECRETS_ROUTE,
      tier: 'cached',
      nav: { group: 'Project', label: SECRETS_TITLE },
      plugin: '@ever-zero/plugin-ui',
    });
  });
});
