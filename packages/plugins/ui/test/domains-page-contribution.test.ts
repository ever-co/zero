/**
 * 052-domains contributed page + creds-free default provider (FR-018/FR-019/FR-020):
 *  • the Domains `DashboardPage` is CONTRIBUTED through the ever-048 `UiSurfacePoint` from
 *    plugin.ts's `register(reg)` (a `UiSurfaceContribution { plugin, pages }`), folded into the
 *    registry AFTER the built-ins, with route `/domains` + the `/domains/<name>` pattern,
 *    `tier: 'cached'`, and `nav: { group: 'Project', label: 'Domains' }` (FR-019);
 *  • under `serve()` the page ROUTES, its nav chrome region is COMPOSED (048 FR-033), and
 *    `GET /_ever/api/v1/pages` LISTS it with its plugin attribution (048 FR-024);
 *  • the page resolves ITS provider through 048's `PageContext.resolve(DomainsProviderRef)` /
 *    `PageDataResolver` seam — the CREDS-FREE default (bound as `provides[DomainsProviderRef]`,
 *    FR-018) yields the REAL pool after a fake-resolver add → verify → attach, and an UNBOUND ref
 *    renders the `table.emptyText` HONEST EMPTY STATE — never a hard "not provisioned" error
 *    (FR-020, 048 FR-032);
 *  • attach mirrors the verified NAME into the workspace project entry's `deploy.domains` as a
 *    reviewable YAML diff, with the LEGACY `deploy.domain` preserved (FR-008/FR-021).
 */

import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { DomainsProviderRef, UiSurfacePoint } from '@ever-zero/plugin';
import type { DnsResolver } from '@ever-zero/core';

import uiPlugin from '../src/plugin.js';
import { UI_MANIFEST } from '../src/manifest.js';
import {
  domainDetailPage,
  domainsPage,
  domainsSurfaceContribution,
} from '../src/surface/domains-page.js';
import {
  createDefaultDomainsProvider,
  createRegistryDomainsMirror,
} from '../src/surface/default-domains-provider.js';
import { DOMAINS_EMPTY_TEXT } from '../src/render/render-domains.js';
import { builtInRegistry, PROJECT_ROUTE_PATTERN } from '../src/render/built-in-pages.js';
import { foldContributions } from '../src/render/page-registry.js';
import { serve } from '../src/server/serve.js';
import type { ServerBinding } from '../src/server/serve.js';
import { handleApiRequest } from '../src/server/api.js';
import type { PagesResponse } from '../src/server/api.js';
import { ALLOW_ALL_SCOPE } from '../src/server/authorize.js';
import { CATALOG, walkNodes } from '../src/render/kit/catalog.js';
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

/** An in-test programmable DnsResolver (match / no-record). */
function fakeDns(): DnsResolver & { publish(name: string, value: string): void } {
  const txt = new Map<string, string>();
  return {
    publish: (name, value) => void txt.set(name, value),
    resolveTxt: async (name) => (txt.has(name) ? [txt.get(name)!] : []),
    resolveCname: async () => null,
  };
}

const findKind = <T extends DashboardNode>(view: RenderedView, kind: string): T[] => {
  const found: T[] = [];
  walkNodes(view.nodes, (n) => {
    if (n.kind === kind) found.push(n as T);
  });
  return found;
};

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe('the contribution shape (FR-019)', () => {
  it('carries the spec descriptor: /domains + the /domains/<name> pattern, cached tier, Project nav', () => {
    expect(domainsSurfaceContribution.plugin).toBe('@ever-zero/plugin-ui');
    expect(domainsSurfaceContribution.pages).toEqual([domainsPage, domainDetailPage]);
    expect(domainsPage.id).toBe('domains');
    expect(domainsPage.route).toBe('/domains');
    expect(domainsPage.tier).toBe('cached');
    expect(domainsPage.nav).toEqual({ group: 'Project', label: 'Domains' });
    expect(typeof domainDetailPage.route).toBe('object');
    expect((domainDetailPage.route as { pattern: RegExp }).pattern.test('/domains/a.example.com')).toBe(true);
  });

  it('plugin.ts CONTRIBUTES it via the kernel UiSurfacePoint and BINDS the creds-free default (FR-018)', () => {
    const added: Array<{ pointId: string; item: unknown }> = [];
    const reg = {
      get: (point: { id: string }) => ({ add: (item: unknown) => void added.push({ pointId: point.id, item }) }),
    };
    uiPlugin.register!(reg as never);
    expect(added.some((a) => a.pointId === UiSurfacePoint.id && a.item === domainsSurfaceContribution)).toBe(true);
    // provides[DomainsProviderRef] = the creds-free default factory.
    const binding = uiPlugin.provides?.find((p) => p.ref.id === DomainsProviderRef.id);
    expect(binding).toBeDefined();
    const provider = (binding!.impl as () => unknown)();
    expect(typeof (provider as { add: unknown }).add).toBe('function');
    expect((provider as Record<string, unknown>)['register']).toBeUndefined(); // add-existing-only
    // The manifest declares the provided token (pre-boot reasoning, §73.2).
    expect(UI_MANIFEST.provides).toContain('ever.domains');
  });

  it('the BOUND default is FILE-BACKED at `.ever/domains.json` under cwd — one-shot verbs and `0 ui` share ONE pool (FR-018, scenario 9)', async () => {
    const { mkdtempSync, existsSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'ever-ui-domains-bind-'));
    // `process.chdir` is unsupported in vitest worker threads — mock `cwd()` instead (the impl
    // reads it lazily per instantiation, which is exactly the seam under test).
    const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(dir);
    try {
      const binding = uiPlugin.provides!.find((p) => p.ref.id === DomainsProviderRef.id)!;
      const first = (binding.impl as () => { add(n: string): Promise<unknown> })();
      await first.add('careers.acme.com');
      // The pool landed at the CLI's `.ever/domains.json` convention (deploy-ops fallback path)…
      expect(existsSync(join(dir, '.ever', 'domains.json'))).toBe(true);
      // …so a SECOND boot's instance (a new process in real life) sees the SAME tracked pool.
      const second = (binding.impl as () => { listSnapshot(): ReadonlyArray<{ name: string }> })();
      expect(second.listSnapshot().map((d) => d.name)).toEqual(['careers.acme.com']);
    } finally {
      cwdSpy.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('folds AFTER the built-ins — a contribution can never shadow them (048 FR-004/FR-006)', () => {
    const registry = builtInRegistry({
      getWorkspace: () => ({ config: { team: 'acme' }, team: { members: [] }, projects: [], state: { files: {} } }),
      socketUrlFor: () => 'ws://127.0.0.1:0/console/x',
    });
    const result = foldContributions(registry, [domainsSurfaceContribution]);
    expect(result.added).toBe(2);
    expect(result.rejected).toEqual([]);
    expect(registry.pages().map((p) => p.id)).toEqual(['projects', 'settings', 'project', 'domains', 'domain-detail']);
    // The built-in pattern route still wins first-match for /projects/<name>.
    expect(registry.match('/projects/acme-careers')?.page.id).toBe('project');
    expect(registry.match('/domains')?.page.id).toBe('domains');
    expect(registry.match('/domains/a.example.com')?.page.id).toBe('domain-detail');
    expect(PROJECT_ROUTE_PATTERN.test('/domains/a.example.com')).toBe(false);
  });
});

describe('the served surface (FR-019/FR-020, 048 FR-024/FR-032/FR-033)', () => {
  async function servedWith(providerBindings?: Record<string, unknown>) {
    return serve({
      workspace: fixtureWorkspace(),
      binding: fakeBinding,
      spawner: { spawn: vi.fn() },
      surfaceContributions: [domainsSurfaceContribution],
      ...(providerBindings ? { providerBindings } : {}),
    });
  }

  it('with the creds-free default BOUND, add → verify (real fake-DNS match) → attach renders the REAL pool', async () => {
    const dns = fakeDns();
    const provider = createDefaultDomainsProvider({ dnsResolver: dns });
    const added = await provider.add('careers.acme.com');
    dns.publish(added.challenge.recordName, added.challenge.recordValue);
    await provider.verify('careers.acme.com');
    await provider.attach('careers.acme.com', ['acme-careers']);

    const dash = await servedWith({ [DomainsProviderRef.id]: provider });
    const view = dash.view('/domains');
    const [table] = findKind<TableNode>(view, 'table');
    expect(table!.rows).toEqual([
      expect.objectContaining({ name: 'careers.acme.com', status: 'verified', projects: 'acme-careers' }),
    ]);
    // The nav chrome region is composed with the contributed Domains item (048 FR-033).
    const [nav] = findKind<NavNode>(view, 'nav');
    expect(nav!.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ href: '/domains', label: 'Domains', group: 'Project', active: true }),
      ]),
    );
    // The detail pattern route resolves too (NFR-009).
    const detail = dash.view('/domains/careers.acme.com');
    expect(detail.title).toBe('careers.acme.com');
    expect(findKind(detail, 'status-badge')).toHaveLength(1);
    await dash.stop();
  });

  it('with the ref UNBOUND, the page renders the HONEST EMPTY STATE — never "not provisioned" (FR-020)', async () => {
    const dash = await servedWith(); // no providerBindings at all — every ref unresolved
    const view = dash.view('/domains');
    const [table] = findKind<TableNode>(view, 'table');
    expect(table!.rows).toEqual([]);
    expect(table!.emptyText).toBe(DOMAINS_EMPTY_TEXT);
    walkNodes(view.nodes, (n) => {
      if (n.kind === 'alert') expect(n.title.toLowerCase()).not.toContain('not provisioned');
    });
    await dash.stop();
  });

  it('GET /_ever/api/v1/pages LISTS the contributed page with its plugin attribution (048 FR-024)', async () => {
    const registry = builtInRegistry({
      getWorkspace: () => ({ config: { team: 'acme' }, team: { members: [] }, projects: [], state: { files: {} } }),
      socketUrlFor: () => 'ws://127.0.0.1:0/console/x',
    });
    foldContributions(registry, [domainsSurfaceContribution]);
    const res = handleApiRequest('/_ever/api/v1/pages', new URLSearchParams(), {
      registry,
      view: (route) => ({ route, title: 'x', tier: 'cached', nodes: [] }) as unknown as RenderedView,
      kitVersion: CATALOG.version,
      scope: ALLOW_ALL_SCOPE,
    });
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body) as { data: PagesResponse };
    const listed = body.data.pages.find((p) => p.id === 'domains');
    expect(listed).toMatchObject({
      route: '/domains',
      tier: 'cached',
      nav: { group: 'Project', label: 'Domains' },
      plugin: '@ever-zero/plugin-ui',
    });
    expect(body.data.pages.find((p) => p.id === 'domain-detail')).toMatchObject({
      route: { pattern: expect.stringContaining('domains') },
    });
  });
});

describe('the registry mirror (FR-008/FR-021, NFR-001/NFR-007)', () => {
  it('attach mirrors the verified NAME into deploy.domains; the LEGACY deploy.domain survives', async () => {
    // Copy the fixture workspace so the write lands in a disposable temp dir (a real YAML diff).
    const dir = mkdtempSync(join(tmpdir(), 'ever-ws-'));
    tempDirs.push(dir);
    cpSync(FIXTURE_WORKSPACE, dir, { recursive: true });
    const ws = fixtureWorkspace(dir);

    const dns = fakeDns();
    const provider = createDefaultDomainsProvider({ dnsResolver: dns, workspace: ws });
    const added = await provider.add('jobs.acme.com');
    dns.publish(added.challenge.recordName, added.challenge.recordValue);
    await provider.verify('jobs.acme.com');
    await provider.attach('jobs.acme.com', ['acme-careers']);

    const entryPath = join(dir, 'projects', 'acme-careers.yml');
    const written = readFileSync(entryPath, 'utf8');
    expect(written).toContain('jobs.acme.com'); // the NEW deploy.domains entry
    expect(written).toContain('careers.acme.example'); // the LEGACY deploy.domain — never lost
    expect(written).not.toContain('ever-verify'); // names ONLY — never the challenge/token (NFR-001)

    // Detach removes the mirrored name again (reviewable + reversible, NFR-007).
    await provider.detach('jobs.acme.com', ['acme-careers']);
    const reverted = readFileSync(entryPath, 'utf8');
    expect(reverted).not.toContain('jobs.acme.com');
    expect(reverted).toContain('careers.acme.example');

    // A mirror against a MISSING entry is skipped, never invented.
    const mirror = createRegistryDomainsMirror(ws);
    await mirror.onAttach!(added, ['no-such-project']);
  });
});
