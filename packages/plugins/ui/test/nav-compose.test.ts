/**
 * @ever-zero/plugin-ui — nav derivation + serve-side COMPOSITION (spec 048 FR-010/FR-033/FR-024):
 * `buildNav` derives the registry NavNode (active route marked, groups ordered); `serve()`
 * PREPENDS it as the FIRST node of every served view WITHOUT touching the page body; with a
 * built-in-only registry the composed nav lists exactly `/`, `/settings`, and the ACTIVE
 * `/projects/<name>`; a contributed page with nav metadata ROUTES and IS SEEN in the chrome; and
 * `assertNoIframe` still passes over every composed view.
 */

import { describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildNav, composeNav } from '../src/render/render-nav.js';
import { createPageRegistry } from '../src/render/page-registry.js';
import type { DashboardPage } from '../src/render/page-registry.js';
import { serve } from '../src/server/serve.js';
import type { ServerBinding } from '../src/server/serve.js';
import { assertNoIframe } from '../src/render/kit/catalog.js';
import type { NavNode } from '../src/render/kit/catalog.js';
import { RenderTier, type RenderedView } from '../src/render/render-dashboard.js';
import { singleProjectFromDataRepo } from '../src/model/single-project.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';

const FIXTURE_WORKSPACE = join(
  fileURLToPath(new URL('../fixtures', import.meta.url)),
  'ever-workspace',
);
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

const page = (
  id: string,
  route: DashboardPage['route'],
  nav?: DashboardPage['nav'],
): DashboardPage => ({
  id,
  route,
  title: id,
  ...(nav !== undefined ? { nav } : {}),
  tier: 'cached',
  project: (ctx): RenderedView => ({
    route: ctx.route,
    title: id,
    tier: RenderTier.Cached,
    nodes: [{ kind: 'heading', level: 1, text: id }],
  }),
});

describe('buildNav (FR-010)', () => {
  it('derives items from nav metadata, marking the active exact route', () => {
    const r = createPageRegistry();
    r.add(page('home', '/', { group: 'Workspace', label: 'Projects', order: 1 }));
    r.add(page('settings', '/settings', { group: 'Workspace', label: 'Settings', order: 2 }));
    const nav = buildNav(r.pages(), { route: '/settings', pageId: 'settings' });
    expect(nav.kind).toBe('nav');
    expect(nav.items).toEqual([
      { href: '/', label: 'Projects', active: false, group: 'Workspace' },
      { href: '/settings', label: 'Settings', active: true, group: 'Workspace' },
    ]);
  });

  it('a page WITHOUT nav metadata is not listed', () => {
    const r = createPageRegistry();
    r.add(page('home', '/', { group: 'W', label: 'Home' }));
    r.add(page('hidden', '/hidden'));
    const nav = buildNav(r.pages(), { route: '/', pageId: 'home' });
    expect(nav.items.map((i) => i.href)).toEqual(['/']);
  });

  it('a PATTERN page appears only while ACTIVE, labelled by param, at the requested (encoded) route', () => {
    const r = createPageRegistry();
    r.add(page('home', '/', { group: 'W', label: 'Projects' }));
    r.add(page('project', { pattern: /^\/projects\/([^/]+)$/ }, { group: 'W', label: 'Project' }));

    const idle = buildNav(r.pages(), { route: '/', pageId: 'home' });
    expect(idle.items.map((i) => i.href)).toEqual(['/']); // no phantom project item

    const active = buildNav(r.pages(), {
      route: '/projects/acme%20careers',
      pageId: 'project',
      param: 'acme careers',
    });
    expect(active.items).toEqual([
      { href: '/', label: 'Projects', active: false, group: 'W' },
      // Percent-encoded href preserved (NFR-008); decoded param as the human label.
      { href: '/projects/acme%20careers', label: 'acme careers', active: true, group: 'W' },
    ]);
  });

  it('groups keep first-seen order; nav.order sorts within a group (stable)', () => {
    const r = createPageRegistry();
    r.add(page('a', '/a', { group: 'One', label: 'A', order: 2 }));
    r.add(page('b', '/b', { group: 'Two', label: 'B' }));
    r.add(page('c', '/c', { group: 'One', label: 'C', order: 1 }));
    const nav = buildNav(r.pages(), { route: '/a', pageId: 'a' });
    expect(nav.items.map((i) => i.label)).toEqual(['C', 'A', 'B']); // One (ordered) then Two
  });
});

describe('composeNav (FR-033)', () => {
  const body: RenderedView = {
    route: '/x',
    title: 'X',
    tier: RenderTier.Cached,
    nodes: [{ kind: 'heading', level: 1, text: 'body' }],
  };

  it('PREPENDS the nav at index 0 leaving the body untouched (FR-002 body preserved)', () => {
    const nav: NavNode = { kind: 'nav', items: [{ href: '/', label: 'Home', active: false }] };
    const composed = composeNav(body, nav);
    expect(composed.nodes[0]).toBe(nav);
    expect(composed.nodes.slice(1)).toEqual(body.nodes);
    expect(body.nodes).toHaveLength(1); // the original view is not mutated
  });

  it('an EMPTY nav composes nothing (the view is returned unchanged)', () => {
    const composed = composeNav(body, { kind: 'nav', items: [] });
    expect(composed).toBe(body);
  });

  it('a page-authored body nav is left untouched (clarification: always prepend the chrome)', () => {
    const withOwnNav: RenderedView = {
      ...body,
      nodes: [{ kind: 'nav', items: [{ href: '/own', label: 'Own', active: false }] }, ...body.nodes],
    };
    const chrome: NavNode = { kind: 'nav', items: [{ href: '/', label: 'Home', active: true }] };
    const composed = composeNav(withOwnNav, chrome);
    expect(composed.nodes[0]).toBe(chrome); // the chrome slot
    expect(composed.nodes[1]).toEqual(withOwnNav.nodes[0]); // the page-owned nav survives in the body
  });
});

describe('serve() composes the nav into every served view (FR-033/FR-024 end-to-end)', () => {
  it('built-in-only registry: the nav lists exactly /, /settings — and the ACTIVE project route', async () => {
    const dash = await serve({
      workspace: fixtureWorkspace(),
      binding: fakeBinding,
      spawner: { spawn: vi.fn() },
    });

    for (const route of ['/', '/settings']) {
      const v = dash.view(route);
      const nav = v.nodes[0] as NavNode;
      expect(nav.kind).toBe('nav');
      expect(nav.items.map((i) => i.href)).toEqual(['/', '/settings']); // exactly the built-ins
      expect(nav.items.find((i) => i.href === route)!.active).toBe(true);
      expect(nav.items.filter((i) => i.active)).toHaveLength(1);
      expect(() => assertNoIframe(v.nodes)).not.toThrow();
    }

    const proj = dash.view('/projects/acme-careers');
    const nav = proj.nodes[0] as NavNode;
    expect(nav.kind).toBe('nav');
    expect(nav.items.map((i) => i.href)).toEqual(['/', '/settings', '/projects/acme-careers']);
    expect(nav.items[2]).toMatchObject({ label: 'acme-careers', active: true });
    expect(() => assertNoIframe(proj.nodes)).not.toThrow();

    await dash.stop();
  });

  it('a CONTRIBUTED page with nav metadata ROUTES and IS SEEN in the chrome (FR-003/FR-010)', async () => {
    const dash = await serve({
      workspace: fixtureWorkspace(),
      binding: fakeBinding,
      spawner: { spawn: vi.fn() },
      surfaceContributions: [
        { plugin: '@ever-zero/deploy-node', pages: [page('deployments', '/deployments', { group: 'Deploy', label: 'Deployments' })] },
      ],
    });

    // It ROUTES: the contributed page answers its declared route through the registry.
    const v = dash.view('/deployments');
    expect(v.title).toBe('deployments');
    // It IS SEEN: the chrome lists it (after the built-ins) and marks it active on its own route.
    const nav = v.nodes[0] as NavNode;
    expect(nav.items.map((i) => i.href)).toEqual(['/', '/settings', '/deployments']);
    expect(nav.items[2]).toMatchObject({ label: 'Deployments', active: true, group: 'Deploy' });
    // …and it appears (inactive) in the nav of every OTHER served view too.
    const home = dash.view('/');
    expect((home.nodes[0] as NavNode).items.map((i) => i.href)).toContain('/deployments');
    // Diagnostics: clean fold.
    expect(dash.surfaceDiagnostics).toEqual({ added: 1, rejected: [] });

    await dash.stop();
  });

  it('an unknown route falls through to the project list with "/" marked active (HTML parity)', async () => {
    const dash = await serve({
      workspace: fixtureWorkspace(),
      binding: fakeBinding,
      spawner: { spawn: vi.fn() },
    });
    const v = dash.view('/totally-unknown');
    expect(v.route).toBe('/');
    const nav = v.nodes[0] as NavNode;
    expect(nav.items.find((i) => i.href === '/')!.active).toBe(true);
    await dash.stop();
  });

  it('single-project mode composes NO nav (no metadata ⇒ byte-identical surface)', async () => {
    const model = singleProjectFromDataRepo({
      name: 'solo',
      dataRepo: { host: 'github', owner: 'a', repo: 'b' },
    });
    const dash = await serve({ model, binding: fakeBinding, spawner: { spawn: vi.fn() } });
    const v = dash.view('/');
    expect(v.nodes[0]!.kind).not.toBe('nav');
    await dash.stop();
  });
});
