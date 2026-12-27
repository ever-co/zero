/**
 * @ever-zero/plugin-ui — the FR-032 `PageDataResolver` / `ctx.resolve` seam (spec 048): the registry
 * runner populates `ctx.resolve` BEFORE `project(ctx)`; a contributed page renders from ITS
 * provider's data (not `ctx.data`); an unbound/ungranted ref resolves `undefined` so the page
 * renders its HONEST EMPTY STATE (`table.emptyText`), never a hard "not provisioned" error; a
 * THROWING bindings source degrades the same way; and a THROWING projector is isolated into a
 * degraded view (one bad page never breaks the dashboard). Includes the end-to-end serve() leg
 * (ServeOptions.providerBindings — the standalone-server wiring of the seam).
 */

import { describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createPageDataResolver,
  createPageRegistry,
  projectPageView,
} from '../src/render/page-registry.js';
import type { DashboardPage, PageContext } from '../src/render/page-registry.js';
import { serve } from '../src/server/serve.js';
import type { ServerBinding } from '../src/server/serve.js';
import { RenderTier, type RenderedView } from '../src/render/render-dashboard.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';
import type { TableNode } from '../src/render/kit/catalog.js';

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

/** A fake feature provider (what the kernel would have bound at boot for a *ProviderRef). */
interface DeploymentsProvider {
  list(): Array<{ id: string; status: string }>;
}
const DeploymentsRef = { id: 'acme.deployments' } as const;

/** A deployments-style contributed page: renders from ITS provider, empty state when unbound. */
const deploymentsPage: DashboardPage = {
  id: 'deployments',
  route: '/deployments',
  title: 'Deployments',
  nav: { group: 'Deploy', label: 'Deployments' },
  tier: 'cached',
  project: (ctx): RenderedView => {
    const provider = ctx.resolve<DeploymentsProvider>(DeploymentsRef);
    const rows = provider ? provider.list().map((d) => ({ id: d.id, status: d.status })) : [];
    return {
      route: ctx.route,
      title: 'Deployments',
      tier: RenderTier.Cached,
      nodes: [
        { kind: 'heading', level: 1, text: 'Deployments' },
        { kind: 'table', columns: [{ key: 'id', label: 'Id' }, { key: 'status', label: 'Status' }], rows, emptyText: 'No deployments yet.' },
      ],
    };
  },
};

const baseCtx = (route: string): Omit<PageContext, 'resolve'> => ({
  route,
  data: { note: 'the whole-workspace model — NOT the feature data' },
  socketUrl: (name) => `ws://127.0.0.1:7017/console/${name}`,
});

describe('createPageDataResolver (FR-032)', () => {
  it('resolves a BOUND ref to the boot-resolved provider instance', () => {
    const provider: DeploymentsProvider = { list: () => [{ id: 'dep-1', status: 'ready' }] };
    const resolver = createPageDataResolver({ [DeploymentsRef.id]: provider });
    const resolve = resolver.resolverFor({ page: deploymentsPage, plugin: '@ever-zero/deploy-node' });
    expect(resolve<DeploymentsProvider>(DeploymentsRef)).toBe(provider);
  });

  it('an UNBOUND ref resolves undefined (shipped default — the page degrades honestly)', () => {
    const resolver = createPageDataResolver({});
    const resolve = resolver.resolverFor({ page: deploymentsPage, plugin: '@ever-zero/deploy-node' });
    expect(resolve(DeploymentsRef)).toBeUndefined();
  });

  it('NO bindings source at all (the standalone server) resolves every ref undefined', () => {
    const resolver = createPageDataResolver();
    const resolve = resolver.resolverFor({ page: deploymentsPage, plugin: '@ever-zero/deploy-node' });
    expect(resolve(DeploymentsRef)).toBeUndefined();
  });

  it('a THROWING bindings source degrades to undefined, never a thrown error (clarification)', () => {
    const resolver = createPageDataResolver(() => {
      throw new Error('identity check blew up');
    });
    const resolve = resolver.resolverFor({ page: deploymentsPage, plugin: '@ever-zero/deploy-node' });
    expect(() => resolve(DeploymentsRef)).not.toThrow();
    expect(resolve(DeploymentsRef)).toBeUndefined();
  });

  it('a function bindings source receives (refId, plugin) — the per-plugin grant seam (NFR-003)', () => {
    const bindings = vi.fn((refId: string, plugin: string) =>
      plugin === '@ever-zero/deploy-node' && refId === DeploymentsRef.id ? { list: () => [] } : undefined,
    );
    const resolver = createPageDataResolver(bindings);
    const granted = resolver.resolverFor({ page: deploymentsPage, plugin: '@ever-zero/deploy-node' });
    expect(granted(DeploymentsRef)).toBeDefined();
    const ungranted = resolver.resolverFor({ page: deploymentsPage, plugin: '@ever-zero/other' });
    expect(ungranted(DeploymentsRef)).toBeUndefined(); // ungranted ⇒ undefined, never escalate
    expect(bindings).toHaveBeenCalledWith('acme.deployments', '@ever-zero/deploy-node');
  });

  it('a malformed ref (no id) resolves undefined', () => {
    const resolver = createPageDataResolver({ x: 1 });
    const resolve = resolver.resolverFor({ page: deploymentsPage, plugin: 'p' });
    expect(resolve({ id: '' })).toBeUndefined();
    expect(resolve({} as { id: string })).toBeUndefined();
  });
});

describe('projectPageView — the resolver runs BEFORE project(ctx) (FR-032)', () => {
  it('a contributed page renders from ITS provider data, not from ctx.data', () => {
    const provider: DeploymentsProvider = { list: () => [{ id: 'dep-1', status: 'ready' }] };
    const resolver = createPageDataResolver({ [DeploymentsRef.id]: provider });
    const view = projectPageView(
      { page: deploymentsPage, plugin: '@ever-zero/deploy-node' },
      baseCtx('/deployments'),
      resolver,
    );
    const table = view.nodes.find((n) => n.kind === 'table') as TableNode;
    expect(table.rows).toEqual([{ id: 'dep-1', status: 'ready' }]);
    expect(JSON.stringify(view.nodes)).not.toContain('whole-workspace'); // provider data, not ctx.data
  });

  it('an unbound ref yields the page\'s HONEST EMPTY STATE (emptyText), never a hard error', () => {
    const view = projectPageView(
      { page: deploymentsPage, plugin: '@ever-zero/deploy-node' },
      baseCtx('/deployments'),
      createPageDataResolver(),
    );
    const table = view.nodes.find((n) => n.kind === 'table') as TableNode;
    expect(table.rows).toEqual([]);
    expect(table.emptyText).toBe('No deployments yet.');
    expect(JSON.stringify(view.nodes)).not.toMatch(/not provisioned/i);
  });

  it('a built-in-style page reads ctx.data unchanged and never needs resolve (NFR-002)', () => {
    const builtIn: DashboardPage = {
      id: 'data-reader',
      route: '/data',
      title: 'Data',
      tier: 'cached',
      project: (ctx): RenderedView => ({
        route: ctx.route,
        title: 'Data',
        tier: RenderTier.Cached,
        nodes: [{ kind: 'text', text: (ctx.data as { note: string }).note }],
      }),
    };
    const view = projectPageView(
      { page: builtIn, plugin: '@ever-zero/plugin-ui' },
      baseCtx('/data'),
      createPageDataResolver(),
    );
    expect(JSON.stringify(view.nodes)).toContain('the whole-workspace model');
  });

  it('a THROWING projector is isolated into an honest degraded view (one bad page ≠ broken dashboard)', () => {
    const bad: DashboardPage = {
      id: 'bad',
      route: '/bad',
      title: 'Bad page',
      tier: 'cached',
      project: () => {
        throw new Error('projector exploded');
      },
    };
    const view = projectPageView({ page: bad, plugin: 'p' }, baseCtx('/bad'), createPageDataResolver());
    expect(view.route).toBe('/bad');
    expect(view.title).toBe('Bad page');
    expect(JSON.stringify(view.nodes)).toContain('This page failed to render.');
    expect(JSON.stringify(view.nodes)).toContain('projector exploded');
  });

  it('an ASYNC projector degrades visibly on the synchronous request path (documented seam)', () => {
    const asyncPage: DashboardPage = {
      id: 'async',
      route: '/async',
      title: 'Async',
      tier: 'cached',
      project: async (ctx) => ({ route: ctx.route, title: 'Async', tier: RenderTier.Cached, nodes: [] }),
    };
    const view = projectPageView({ page: asyncPage, plugin: 'p' }, baseCtx('/async'), createPageDataResolver());
    expect(JSON.stringify(view.nodes)).toContain('This page failed to render.');
  });
});

describe('serve() threads providerBindings into contributed pages (FR-032 end-to-end)', () => {
  it('a contributed page served over the registry renders from its bound provider', async () => {
    const dash = await serve({
      workspace: fixtureWorkspace(),
      binding: fakeBinding,
      spawner: { spawn: vi.fn() },
      surfaceContributions: [{ plugin: '@ever-zero/deploy-node', pages: [deploymentsPage] }],
      providerBindings: {
        [DeploymentsRef.id]: { list: () => [{ id: 'dep-9', status: 'ready' }] } satisfies DeploymentsProvider,
      },
    });
    const view = dash.view('/deployments');
    expect(JSON.stringify(view.nodes)).toContain('dep-9');
    await dash.stop();
  });

  it('the SAME page with NO bindings renders its empty state (creds-free default)', async () => {
    const dash = await serve({
      workspace: fixtureWorkspace(),
      binding: fakeBinding,
      spawner: { spawn: vi.fn() },
      surfaceContributions: [{ plugin: '@ever-zero/deploy-node', pages: [deploymentsPage] }],
    });
    const view = dash.view('/deployments');
    expect(JSON.stringify(view.nodes)).toContain('No deployments yet.');
    expect(JSON.stringify(view.nodes)).not.toContain('dep-9');
    await dash.stop();
  });
});
