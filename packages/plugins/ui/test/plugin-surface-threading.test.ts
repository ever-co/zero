/**
 * @ever-zero/plugin-ui — the plugin-side `UiSurfacePoint` threading (spec 048 FR-003/FR-004, Acceptance
 * scenarios 2 & 11 end-to-end): the kernel-contributed `ui` verb (`uiCommandContribution.run`)
 * reads the kernel-accumulated `surfaceContributions` off its invocation context and threads them
 * into `serve({ surfaceContributions })` — so a page ANOTHER plugin contributed is folded in AFTER
 * the built-ins, actually ROUTES at its declared route, and APPEARS in the composed nav on `0 ui`.
 * A malformed item on the accumulator is dropped before the fold; with none supplied the surface is
 * byte-identical to today's (FR-009). Creds-free: fixture workspace, real loopback server, no model.
 */

import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { uiCommandContribution } from '../src/plugin.js';
import type { UiCommandResult } from '../src/command/ui-command.js';
import type { DashboardPage } from '../src/render/page-registry.js';
import type { NavNode } from '../src/render/kit/catalog.js';

const FIXTURE_WORKSPACE = join(
  fileURLToPath(new URL('../fixtures', import.meta.url)),
  'ever-workspace',
);

/** A minimal contributed page (what a deploy-* plugin would put on `UiSurfacePoint`). */
const deploymentsPage: DashboardPage = {
  id: 'deployments',
  route: '/deployments',
  title: 'Deployments',
  nav: { group: 'Deploy', label: 'Deployments' },
  tier: 'cached',
  project: (ctx) => ({
    route: ctx.route,
    title: 'Deployments',
    tier: 'cached',
    nodes: [
      { kind: 'heading', level: 1, text: 'Deployments' },
      {
        kind: 'table',
        columns: [{ key: 'id', label: 'Id' }],
        rows: [],
        emptyText: 'No deployments yet.',
      },
    ],
  }),
};

describe('uiCommandContribution threads UiSurfacePoint contributions into serve() (048 FR-003/FR-004)', () => {
  it('a contributed page routes, is navigable, and is reported in surfaceDiagnostics on `0 ui`', async () => {
    const result = (await uiCommandContribution.run!({
      args: { path: FIXTURE_WORKSPACE, noOpen: true },
      surfaceContributions: [
        { plugin: '@ever-zero/deploy-node', pages: [deploymentsPage] },
        // Malformed accumulator items are DROPPED before the fold (never a boot failure).
        { bogus: true },
        null,
      ],
    })) as UiCommandResult;

    try {
      // The fold ran: exactly the one well-formed contribution joined the registry.
      expect(result.dashboard.surfaceDiagnostics).toEqual({ added: 1, rejected: [] });

      // Acceptance 2: the contributed page is ROUTABLE at its declared route…
      const view = result.dashboard.view('/deployments');
      expect(view.title).toBe('Deployments');
      expect(JSON.stringify(view.nodes)).toContain('No deployments yet.');

      // …and Acceptance 11: it is SEEN — the composed chrome nav (index 0) lists it by nav.label.
      const nav = view.nodes[0] as NavNode;
      expect(nav.kind).toBe('nav');
      expect(nav.items.map((i) => i.label)).toContain('Deployments');
      const item = nav.items.find((i) => i.label === 'Deployments')!;
      expect(item.href).toBe('/deployments');
      expect(item.active).toBe(true);
    } finally {
      await result.dashboard.stop();
    }
  });

  it('threads ctx.providerBindings into serve() so the Domains page resolves the BOOT-BOUND provider (052 FR-018/FR-020)', async () => {
    // The provider the kernel bound behind `ever.domains` (the creds-free default) with one real
    // tracked domain — threaded through the invocation, the page's ctx.resolve must reach IT.
    const { createDefaultDomainsProvider } = await import('../src/surface/default-domains-provider.js');
    const { domainsSurfaceContribution } = await import('../src/surface/domains-page.js');
    const provider = createDefaultDomainsProvider({
      dnsResolver: { resolveTxt: async () => [], resolveCname: async () => null },
    });
    await provider.add('careers.acme.com');

    const result = (await uiCommandContribution.run!({
      args: { path: FIXTURE_WORKSPACE, noOpen: true },
      surfaceContributions: [domainsSurfaceContribution],
      providerBindings: { 'ever.domains': provider },
    })) as UiCommandResult;

    try {
      // The page resolved the THREADED provider and rendered its REAL pool (not the empty state).
      const view = result.dashboard.view('/domains');
      expect(view.title).toBe('Domains');
      expect(JSON.stringify(view.nodes)).toContain('careers.acme.com');
    } finally {
      await result.dashboard.stop();
    }
  });


  it("with no surfaceContributions on the invocation, the surface is built-ins + the package's OWN 049 deployments pages (FR-009 additively extended)", async () => {
    const result = (await uiCommandContribution.run!({
      args: { path: FIXTURE_WORKSPACE, noOpen: true },
    })) as UiCommandResult;
    try {
      // 049 FR-014: even with NOTHING threaded from the kernel, `0 ui` folds this package's own
      // Deployments contribution (list + detail — the `withDefaultSurfaceContributions` default),
      // so a local install always ROUTES /deployments. No third-party page joined; none rejected.
      expect(result.dashboard.surfaceDiagnostics).toEqual({ added: 2, rejected: [] });
      // '/deployments' now resolves the contributed page — with the honest creds-free empty state
      // (the fixture workspace has no recorded deploys), never a fall-through or a broken view.
      const view = result.dashboard.view('/deployments');
      expect(view.route).toBe('/deployments');
      expect(view.title).toBe('Deployments');
      expect(JSON.stringify(view.nodes)).toContain('No deployments yet');
      // Built-in routes are untouched: an UNKNOWN route still falls through to the project list.
      expect(result.dashboard.view('/definitely-not-a-page').route).toBe('/');
    } finally {
      await result.dashboard.stop();
    }
  });
});
