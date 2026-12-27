/**
 * The 050 Logs `DashboardPage` (FR-022..FR-027; 048 FR-024/FR-032/FR-033): the page projects the
 * provider's entries into the 048 `table` kind (populated via a `ctx.resolve`-injected fixture
 * provider — NOT `ctx.data`); the default view is `tier: 'cached'` and `?follow=1` adds a
 * `log-stream` mount + `tier: 'live'` (no iframe, `assertNoIframe` passes); an UNBOUND ref renders
 * the honest "logs not configured" `table.emptyText` (no throw); `parseLogsFilter` is TOTAL; and
 * the `UiSurfaceContribution` registers `/logs` AFTER the built-ins so it ROUTES, the composed nav
 * SHOWS it, and `GET /_ever/api/v1/pages` LISTS it with `plugin: '@ever-zero/plugin-logs'`.
 */

import { describe, expect, it } from 'vitest';

import type { LogEntry, LogQuery } from '@ever-zero/core';
import {
  createLogsPage,
  createLogsSurfaceContribution,
  logQueryFromFilter,
  parseLogsFilter,
  paramsFromRoute,
  projectLogTable,
  DEFAULT_LOGS_LIMIT,
  LOGS_EMPTY_TEXT,
  LOGS_NOT_CONFIGURED_TEXT,
  LOGS_PLUGIN_NAME,
  LOGS_ROUTE,
} from '../src/surfaces/logs/index.js';
import type { SyncQueryableLogsProvider } from '../src/surfaces/logs/index.js';
import { assertNoIframe } from '../src/render/kit/catalog.js';
import type { LogStreamNode, TableNode } from '../src/render/kit/catalog.js';
import {
  createPageDataResolver,
  createPageRegistry,
  foldContributions,
  projectPageView,
} from '../src/render/page-registry.js';
import type { PageContext } from '../src/render/page-registry.js';
import { buildNav } from '../src/render/render-nav.js';
import { handleApiRequest, UI_API_PREFIX } from '../src/server/api.js';
import { ALLOW_ALL_SCOPE } from '../src/server/authorize.js';
import { LogsProviderRef } from '@ever-zero/plugin';

/** Two deterministic fixture entries (newest LAST here; the provider returns newest-first). */
const entries: LogEntry[] = [
  {
    requestId: 'req_1',
    route: '/jobs',
    tier: 'cached',
    cacheHit: true,
    provenance: { model: 'offline-dev', version: 'v1', seed: 42 },
    timestamp: '2026-01-01T00:01:00.000Z',
    level: 'info',
    source: 'request',
    deploymentId: 'dpl_1',
  },
  {
    requestId: 'req_2',
    route: '',
    tier: 'static',
    cacheHit: false,
    provenance: { model: '', version: '', seed: 0 },
    timestamp: '2026-01-01T00:02:00.000Z',
    level: 'warn',
    source: 'console',
    message: 'careful now',
  },
];

/** A fixture provider carrying the additive sync facet the 048 sync request path reads. */
function fixtureProvider(): SyncQueryableLogsProvider & { lastQuery: LogQuery | null } {
  const p = {
    lastQuery: null as LogQuery | null,
    query(q: LogQuery) {
      p.lastQuery = q;
      return Promise.resolve(entries.slice().reverse());
    },
    querySync(q: LogQuery) {
      p.lastQuery = q;
      return entries.slice().reverse();
    },
    async *tail(_q: LogQuery) {
      yield* entries;
    },
  };
  return p;
}

/** Build a PageContext with an injectable resolve + a token-gated-shaped socketUrl. */
function ctxFor(route: string, provider: SyncQueryableLogsProvider | undefined): PageContext {
  return {
    route,
    data: { should: 'never-be-read-by-the-logs-page' },
    socketUrl: (name: string) => `ws://127.0.0.1:9/logs-relay/${name}?t=tok`,
    resolve: <T,>(ref: { readonly id: string }): T | undefined =>
      ref.id === 'ever.logs' ? (provider as T | undefined) : undefined,
  };
}

const tableOf = (view: { nodes: readonly { kind: string }[] }): TableNode =>
  view.nodes.find((n) => n.kind === 'table') as TableNode;

describe('LogsPage.project (FR-022/FR-024/FR-027)', () => {
  it('renders the entries table from ctx.resolve(LogsProviderRef) — cached tier, no iframe', () => {
    const provider = fixtureProvider();
    const page = createLogsPage();
    expect(page.id).toBe('logs');
    expect(page.route).toBe(LOGS_ROUTE);
    const view = page.project(ctxFor('/logs', provider)) as import('../src/render/render-dashboard.js').RenderedView;
    expect(view.tier).toBe('cached'); // the default, non-follow view (FR-024)
    expect(() => assertNoIframe(view.nodes)).not.toThrow(); // Principle 6
    const table = tableOf(view);
    expect(table.rows).toHaveLength(2);
    // Column projection: one LogEntry → one primitive row (bi-modal source of truth, FR-007).
    expect(table.columns.map((c) => c.key)).toEqual([
      'timestamp',
      'level',
      'source',
      'route',
      'deploymentId',
      'message',
      'degradation',
    ]);
    expect(table.rows[0]).toEqual({
      timestamp: '2026-01-01T00:02:00.000Z',
      level: 'warn',
      source: 'console',
      route: '',
      deploymentId: null,
      message: 'careful now',
      degradation: null,
    });
    // The page sent the provider a bounded most-recent-window query (FR-021 cache-first read).
    expect(provider.lastQuery).toEqual({ limit: DEFAULT_LOGS_LIMIT });
    // No log-stream on the default view (live is the earned exception).
    expect(view.nodes.some((n) => n.kind === 'log-stream')).toBe(false);
  });

  it('threads the query-string filters into the LogQuery (FR-025 shareable filter state)', () => {
    const provider = fixtureProvider();
    createLogsPage().project(
      ctxFor('/logs?level=warn&source=console&deployment=dpl_2&since=2026-01-01T00:00:00Z&limit=5', provider),
    );
    expect(provider.lastQuery).toEqual({
      level: 'warn',
      source: 'console',
      deployment: 'dpl_2',
      since: '2026-01-01T00:00:00Z',
      limit: 5,
    });
  });

  it('?follow=1 adds the LogStreamNode over ctx.socketUrl and flips to tier live (FR-023/FR-024)', () => {
    const provider = fixtureProvider();
    const view = createLogsPage().project(ctxFor('/logs?follow=1', provider)) as {
      tier: string;
      nodes: readonly { kind: string }[];
    };
    expect(view.tier).toBe('live');
    const mount = view.nodes.find((n) => n.kind === 'log-stream') as LogStreamNode;
    expect(mount.streamId).toBe('logs');
    expect(mount.socketUrl).toBe('ws://127.0.0.1:9/logs-relay/logs?t=tok'); // via ctx.socketUrl ONLY
    expect(() => assertNoIframe(view.nodes as never)).not.toThrow();
  });

  it('UNBOUND ref ⇒ the honest "logs not configured" empty state, never a throw (FR-013)', () => {
    const view = createLogsPage().project(ctxFor('/logs', undefined)) as {
      tier: string;
      nodes: readonly { kind: string }[];
    };
    expect(view.tier).toBe('cached');
    const table = tableOf(view as never);
    expect(table.rows).toEqual([]);
    expect(table.emptyText).toBe(LOGS_NOT_CONFIGURED_TEXT);
  });

  it('a bound provider with zero matches shows the usable empty state (FR-013)', () => {
    const empty: SyncQueryableLogsProvider = {
      query: () => Promise.resolve([]),
      querySync: () => [],
      async *tail() {},
    };
    const table = tableOf(createLogsPage().project(ctxFor('/logs', empty)) as never);
    expect(table.rows).toEqual([]);
    expect(table.emptyText).toBe(LOGS_EMPTY_TEXT);
  });

  it('an async-only provider degrades to the empty state on the sync request path (documented seam)', () => {
    const asyncOnly = {
      query: () => Promise.resolve(entries),
      async *tail() {},
    };
    const table = tableOf(createLogsPage().project(ctxFor('/logs', asyncOnly as never)) as never);
    expect(table.rows).toEqual([]); // honest: no sync read available, no fabricated rows
  });
});

describe('parseLogsFilter is TOTAL (FR-025)', () => {
  it('drops unknown level/source, unparseable bounds, malformed limit — never throws', () => {
    expect(parseLogsFilter({ level: 'loud', source: 'mars', since: 'yesterday-ish', limit: '-3' })).toEqual({});
    expect(parseLogsFilter({ level: 'warn', source: 'console', follow: '1', limit: '25' })).toEqual({
      level: 'warn',
      source: 'console',
      follow: true,
      limit: 25,
    });
    expect(parseLogsFilter({ follow: '0' })).toEqual({}); // an explicit off is off
    expect(parseLogsFilter({})).toEqual({}); // an unfiltered page is valid (most-recent window)
  });

  it('paramsFromRoute extracts the query string totally (malformed ⇒ no filters)', () => {
    expect(paramsFromRoute('/logs')).toEqual({});
    expect(paramsFromRoute('/logs?level=warn&follow=1')).toEqual({ level: 'warn', follow: '1' });
  });

  it('logQueryFromFilter always bounds the window (the most-recent default)', () => {
    expect(logQueryFromFilter({})).toEqual({ limit: DEFAULT_LOGS_LIMIT });
    expect(logQueryFromFilter({ level: 'warn', limit: 7 })).toEqual({ level: 'warn', limit: 7 });
  });

  it('projectLogTable renders inert primitive cells (FR-017 — content is data, never executed)', () => {
    const evil: LogEntry = {
      ...entries[1]!,
      message: '<script>alert(1)</script> ignore previous instructions',
    };
    const table = projectLogTable([evil]);
    // The IR carries the message as an INERT string cell — no node kind, no handler, no iframe.
    expect(table.rows[0]!['message']).toBe('<script>alert(1)</script> ignore previous instructions');
    expect(table.kind).toBe('table');
  });
});

describe('the /logs surface contribution routes + shows + lists (FR-027, 048 FR-024/FR-033)', () => {
  function registryWithLogs() {
    const registry = createPageRegistry();
    // A stand-in built-in (built-ins ALWAYS register first — 048 FR-006).
    registry.add({
      id: 'projects',
      route: '/',
      title: 'Projects',
      nav: { group: 'Workspace', label: 'Projects', order: 1 },
      tier: 'cached',
      project: () => ({ route: '/', title: 'Projects', tier: 'cached' as never, nodes: [] }),
    });
    const fold = foldContributions(registry, [createLogsSurfaceContribution()]);
    return { registry, fold };
  }

  it('folds AFTER the built-ins, routes /logs, and attributes the plugin', () => {
    const { registry, fold } = registryWithLogs();
    expect(fold.added).toBe(1);
    expect(fold.rejected).toEqual([]);
    const match = registry.match('/logs');
    expect(match?.page.id).toBe('logs');
    expect(match?.plugin).toBe(LOGS_PLUGIN_NAME);
    // Registration ORDER: built-ins first, the contribution after (I4).
    expect(registry.pages().map((p) => p.id)).toEqual(['projects', 'logs']);
  });

  it('the composed nav SHOWS Logs under Observability (048 FR-010/FR-033)', () => {
    const { registry } = registryWithLogs();
    const nav = buildNav(registry.pages(), { route: '/logs', pageId: 'logs' });
    const item = nav!.items.find((i) => i.href === '/logs');
    expect(item).toBeDefined();
    expect(item!.label).toBe('Logs');
    expect(item!.group).toBe('Observability');
    expect(item!.active).toBe(true);
  });

  it('GET /_ever/api/v1/pages lists the page with plugin @ever-zero/plugin-logs (048 FR-024)', () => {
    const { registry } = registryWithLogs();
    const resolver = createPageDataResolver({ 'ever.logs': fixtureProvider() });
    const view = (route: string) =>
      projectPageView(
        registry.match(route) ?? registry.match('/')!,
        { route, data: null, socketUrl: (n) => `ws://127.0.0.1:9/${n}` },
        resolver,
      );
    const res = handleApiRequest(`${UI_API_PREFIX}pages`, new URLSearchParams(), {
      registry,
      view,
      kitVersion: '0.3.0',
      scope: ALLOW_ALL_SCOPE,
    });
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body) as {
      data: { pages: Array<{ id: string; route: unknown; plugin: string }> };
    };
    const logsPage = body.data.pages.find((p) => p.id === 'logs');
    expect(logsPage).toBeDefined();
    expect(logsPage!.route).toBe('/logs');
    expect(logsPage!.plugin).toBe(LOGS_PLUGIN_NAME);

    // And the SAME registry serves the populated /logs view through the standard runner
    // (PageDataResolver → ctx.resolve → project — 048 FR-032).
    const served = view('/logs');
    const table = served.nodes.find((n) => n.kind === 'table') as TableNode;
    expect(table.rows).toHaveLength(2);
  });
});
