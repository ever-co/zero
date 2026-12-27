/**
 * The Logs `DashboardPage` — the 050-logs UI surface at the stable route `/logs` (spec 050
 * FR-022..FR-027; design §67, §15.2). CONTRIBUTED through the 048 `UiSurfacePoint` from
 * `@ever-zero/plugin-logs` (`{ plugin: '@ever-zero/plugin-logs', pages: [logsPage] }`, folded AFTER the
 * built-ins, with `nav: { group: 'Observability', label: 'Logs' }`) so `0 ui` ROUTES `/logs`, the
 * composed nav SHOWS it, and `GET /_ever/api/v1/pages` LISTS it (048 FR-024/FR-033).
 *
 * DATA PATH (FR-027, 048 FR-032): the page resolves ITS `LogsProvider` via
 * `ctx.resolve(LogsProviderRef)` — populated by the 048 `PageDataResolver` immediately before
 * `project(ctx)` under the plugin's least-privilege grant — NOT from the whole-workspace
 * `ctx.data`. An UNBOUND ref yields `undefined` and the page renders its HONEST EMPTY STATE (the
 * 048 `table.emptyText`), never a hard "not provisioned" error (FR-013, NFR-005).
 *
 * SYNC REQUEST PATH: the 048 local dashboard request path is synchronous (`projectPageView`
 * isolates a Promise-returning projector into a degraded view), so this page reads entries through
 * the shipped provider's ADDITIVE synchronous facet ({@link SyncQueryableLogsProvider.querySync} —
 * the local `ever.output/logs.jsonl` store answers from memory). An async-only provider degrades
 * to the honest empty state with guidance rather than a broken page (a future async dispatch
 * widens this behind the same seam; documented — 048 projectPageView note).
 *
 * CACHE-FIRST (Principle 4, FR-024): the default view is `tier: 'cached'` (a deterministic
 * `query` derivation — no model is ever consulted, NFR-008); only `?follow=1` adds the 048
 * `LogStreamNode` live mount + the `'live'` tier, over a token-gated loopback socket built via
 * `ctx.socketUrl` — never an iframe (Principle 6, FR-023, NFR-006). Filter state lives in the
 * query string so a filtered view is shareable (NFR-009); parsing is TOTAL — an unknown
 * `level`/`source` or unparseable bound is DROPPED, never an error (FR-025). Log content renders
 * INERT (FR-017); a secret-shaped value has already been masked by the store (NFR-004).
 */

import { LOG_LEVELS, LOG_SOURCES } from '@ever-zero/core';
import type { LogEntry, LogLevel, LogQuery, LogSource, LogsProvider } from '@ever-zero/core';
import { LogsProviderRef } from '@ever-zero/plugin';
import { RenderTier } from '../../render/render-dashboard.js';
import type { RenderedView } from '../../render/render-dashboard.js';
import type { DashboardNode, TableNode } from '../../render/kit/catalog.js';
import type { DashboardPage, PageContext, UiSurfaceContribution } from '../../render/page-registry.js';

/** The plugin the Logs page is contributed by (050 FR-027; the optional logs plugin). */
export const LOGS_PLUGIN_NAME = '@ever-zero/plugin-logs';

/** The stable Logs route (Principle 11, NFR-009). */
export const LOGS_ROUTE = '/logs';

/** The stable columns the entries table projects from each `LogEntry` (050 contract). */
export const LOG_TABLE_COLUMNS = [
  { key: 'timestamp', label: 'Time' },
  { key: 'level', label: 'Level' },
  { key: 'source', label: 'Source' },
  { key: 'route', label: 'Route' },
  { key: 'deploymentId', label: 'Deployment' },
  { key: 'message', label: 'Message' },
  // 050 FR-028: how the request was degraded (the kinds, comma-separated), empty when clean.
  // APPENDED so the existing column indices are unchanged (additive).
  { key: 'degradation', label: 'Degraded' },
] as const;

/** The default most-recent window when no `limit` chip is set (mirrors the `0 logs` one-shot cap). */
export const DEFAULT_LOGS_LIMIT = 200;

/** The empty-state line when the provider is unbound (FR-013 — "logs not configured"). */
export const LOGS_NOT_CONFIGURED_TEXT =
  'Logs are not configured for this project. Install @ever-zero/plugin-logs (or bind a logs provider ' +
  'under ever.logs) to collect and query log entries.';

/** The empty-state line when the provider is bound but nothing matches (a usable first-run state). */
export const LOGS_EMPTY_TEXT = 'No log entries match this view yet.';

/**
 * The decoded filter state of the Logs page — the chips, parsed TOTALLY from the query string and
 * passed straight to `LogsProvider.query`/`tail` (FR-025).
 */
export interface LogsFilter {
  readonly level?: LogLevel;
  readonly source?: LogSource;
  readonly deployment?: string;
  readonly since?: string;
  readonly until?: string;
  readonly follow?: boolean;
  readonly limit?: number;
}

/**
 * The ADDITIVE synchronous facet the shipped local store's provider carries so the 048 synchronous
 * request path can render a populated table (see the header note). Structural + optional: an
 * async-only `LogsProvider` is still valid (the page then renders its honest empty state).
 */
export interface SyncQueryableLogsProvider extends LogsProvider {
  /** Answer `query` synchronously from the in-memory index (the local store's read side). */
  querySync?(q: LogQuery): readonly LogEntry[];
}

/** Parse one query-string param bag value as a trimmed non-empty string, else undefined. */
function str(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t !== undefined && t.length > 0 ? t : undefined;
}

/** TOTAL: an ISO bound is kept only when `Date.parse` accepts it (else DROPPED — FR-025). */
function isoBound(v: string | undefined): string | undefined {
  const t = str(v);
  return t !== undefined && !Number.isNaN(Date.parse(t)) ? t : undefined;
}

/**
 * Parse a params record (the page's `?level=warn&source=console&…` chips) into a typed
 * {@link LogsFilter}. TOTAL + PURE: an unknown `level`/`source`, an unparseable `since`/`until`,
 * or a malformed `limit` is DROPPED (treated as "no filter"); it never throws (FR-025).
 */
export function parseLogsFilter(params: Readonly<Record<string, string | undefined>>): LogsFilter {
  const level = str(params['level']);
  const source = str(params['source']);
  const limitRaw = str(params['limit']);
  const limitNum = limitRaw !== undefined ? Number(limitRaw) : Number.NaN;
  const follow = str(params['follow']);
  return {
    ...(level !== undefined && (LOG_LEVELS as readonly string[]).includes(level)
      ? { level: level as LogLevel }
      : {}),
    ...(source !== undefined && (LOG_SOURCES as readonly string[]).includes(source)
      ? { source: source as LogSource }
      : {}),
    ...(str(params['deployment']) !== undefined ? { deployment: str(params['deployment'])! } : {}),
    ...(isoBound(params['since']) !== undefined ? { since: isoBound(params['since'])! } : {}),
    ...(isoBound(params['until']) !== undefined ? { until: isoBound(params['until'])! } : {}),
    ...(follow !== undefined && follow !== '0' && follow !== 'false' ? { follow: true } : {}),
    ...(Number.isFinite(limitNum) && limitNum > 0 ? { limit: Math.floor(limitNum) } : {}),
  };
}

/** Extract the `?query=string` params from a route (the 048 `ctx.route` may carry one). TOTAL. */
export function paramsFromRoute(route: string): Record<string, string | undefined> {
  const qs = route.indexOf('?');
  if (qs < 0) return {};
  const out: Record<string, string | undefined> = {};
  try {
    for (const [k, v] of new URLSearchParams(route.slice(qs + 1))) out[k] = v;
  } catch {
    /* a malformed query string is treated as no filters (FR-025 totality). */
  }
  return out;
}

/** Build the `LogQuery` the page sends the provider from its parsed filter chips (one vocabulary). */
export function logQueryFromFilter(filter: LogsFilter): LogQuery {
  return {
    ...(filter.level !== undefined ? { level: filter.level } : {}),
    ...(filter.source !== undefined ? { source: filter.source } : {}),
    ...(filter.deployment !== undefined ? { deployment: filter.deployment } : {}),
    ...(filter.since !== undefined ? { since: filter.since } : {}),
    ...(filter.until !== undefined ? { until: filter.until } : {}),
    ...(filter.follow !== undefined ? { follow: filter.follow } : {}),
    limit: filter.limit ?? DEFAULT_LOGS_LIMIT,
  };
}

/**
 * Project a `LogEntry[]` into the entries {@link TableNode} (the table half of the page). PURE +
 * deterministic: columns are {@link LOG_TABLE_COLUMNS}; rows are primitive cells (log content is
 * INERT text — FR-017); `emptyText` gives a usable empty state (FR-013). One `LogEntry` also
 * projects to the agent JSON row via 048's `ui-json-api` from the SAME view — bi-modal (FR-007).
 */
export function projectLogTable(entries: readonly LogEntry[], emptyText: string = LOGS_EMPTY_TEXT): TableNode {
  return {
    kind: 'table',
    columns: LOG_TABLE_COLUMNS.map((c) => ({ key: c.key, label: c.label })),
    rows: entries.map((e) => ({
      timestamp: e.timestamp,
      level: e.level,
      source: e.source,
      route: e.route,
      deploymentId: e.deploymentId ?? null,
      message: e.message ?? null,
      // Array-guarded: a provider that did not normalise must not crash the page (050 FR-028).
      degradation: Array.isArray(e.degradation) && e.degradation.length > 0
        ? e.degradation.map((d) => String(d?.kind ?? '')).filter((k) => k.length > 0).join(', ') || null
        : null,
    })),
    emptyText,
  };
}

/** The human-readable filter summary line (the chips affordance; inert text, never a control). */
function filterSummary(filter: LogsFilter): string {
  const chips: string[] = [];
  if (filter.level !== undefined) chips.push(`level>=${filter.level}`);
  if (filter.source !== undefined) chips.push(`source=${filter.source}`);
  if (filter.deployment !== undefined) chips.push(`deployment=${filter.deployment}`);
  if (filter.since !== undefined) chips.push(`since=${filter.since}`);
  if (filter.until !== undefined) chips.push(`until=${filter.until}`);
  return chips.length > 0 ? `Filters: ${chips.join(' · ')}` : 'Filters: none (most recent window)';
}

/**
 * Build the Logs `DashboardPage` (048 FR-005 descriptor). The descriptor's declared `tier` is
 * `'cached'` (the default, non-follow view — FR-024); the RETURNED view flips to `'live'` (+ the
 * `LogStreamNode` mount) only when `?follow=1` is requested.
 */
export function createLogsPage(): DashboardPage {
  return {
    id: 'logs',
    route: LOGS_ROUTE,
    title: 'Logs',
    nav: { group: 'Observability', label: 'Logs' },
    tier: 'cached',
    project(ctx: PageContext): RenderedView {
      const filter = parseLogsFilter(paramsFromRoute(ctx.route));
      const query = logQueryFromFilter(filter);
      const provider = ctx.resolve<SyncQueryableLogsProvider>(LogsProviderRef);

      const nodes: DashboardNode[] = [
        { kind: 'heading', level: 1, text: 'Logs' },
        { kind: 'text', text: filterSummary(filter) },
      ];

      if (provider === undefined) {
        // FR-013 / 048 FR-032: unbound/ungranted ref ⇒ the honest "not configured" empty state.
        nodes.push(projectLogTable([], LOGS_NOT_CONFIGURED_TEXT));
        return { route: LOGS_ROUTE, title: 'Logs', tier: RenderTier.Cached, nodes };
      }

      // The shipped local provider answers synchronously; an async-only provider renders the
      // honest empty state on this synchronous request path (see the header note).
      const entries = typeof provider.querySync === 'function' ? provider.querySync(query) : [];
      nodes.push(projectLogTable(entries, LOGS_EMPTY_TEXT));

      if (filter.follow === true) {
        // FR-023/NFR-006: the live tail is a DOM stream mount over a token-gated loopback socket
        // built via ctx.socketUrl — NEVER an iframe. Live is the earned exception (FR-024).
        nodes.push({ kind: 'log-stream', streamId: 'logs', socketUrl: ctx.socketUrl('logs') });
        return { route: LOGS_ROUTE, title: 'Logs', tier: RenderTier.Live, nodes };
      }
      return { route: LOGS_ROUTE, title: 'Logs', tier: RenderTier.Cached, nodes };
    },
  };
}

/**
 * The 048 `UiSurfaceContribution` `@ever-zero/plugin-logs` registers through `UiSurfacePoint` from its
 * `register(reg)` (FR-027) — the registry folds the page in AFTER the built-ins, so `/logs`
 * routes, appears in the nav, and lists in `…/pages` with `plugin: '@ever-zero/plugin-logs'`.
 */
export function createLogsSurfaceContribution(): UiSurfaceContribution {
  return { plugin: LOGS_PLUGIN_NAME, pages: [createLogsPage()] };
}
