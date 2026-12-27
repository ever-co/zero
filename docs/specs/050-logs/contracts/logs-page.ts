/**
 * Contract: logs-page
 * Feature: 050-logs (a Logs view for a single project; the platform wraps it for all projects)
 *
 * The Logs `DashboardPage` — the UI surface contribution (048) that renders the project's logs as a
 * Ever Zero app: a `table` of entries + a `log-stream` live mount + filter controls (level / source /
 * deployment / time-range). It consumes the {@link LogsProvider} (./logs-provider.ts) and projects
 * each {@link LogEntry} (./log-entry.ts) into the 048 IR node kinds — never bespoke web code (Principle
 * 1/2).
 *
 * WHAT THIS BUILDS ON (the interlock — do not reinvent):
 *   - 048 `UiSurfacePoint` (`definePoint<UiSurfaceContribution>('ever.ui-surface')`) / `DashboardPage` /
 *     `DashboardPageRegistry` / `PageContext` — the page CONTRIBUTION + registration + render seam.
 *     `@ever-zero/plugin-logs`'s `register(reg)` contributes `{ plugin: '@ever-zero/plugin-logs', pages: [LogsPage] }`
 *     so the registry folds this page in AFTER the built-ins, with `nav: { group: 'Observability',
 *     label: 'Logs' }` — making `0 ui` ROUTE `/logs`, the nav SHOW it (048 FR-033), and
 *     `GET /_ever/api/v1/pages` LIST it (048 FR-024). This is an actual routed/seen page, not just an
 *     IR builder (FR-027).
 *   - 048 `ctx.resolve(ref)` / the `PageDataResolver` seam (048 FR-032) — the page resolves ITS
 *     `LogsProvider` via `ctx.resolve(LogsProviderRef)` (run immediately before `project(ctx)` under the
 *     plugin's least-privilege grant), NOT from the whole-workspace `ctx.data`; an unbound ref returns
 *     `undefined` and the page renders its honest empty state (`table.emptyText`).
 *   - 048 `TableNode` (the deployments/plugin/domain table) and `LogStreamNode` (the DOM log/console
 *     mount — NOT an iframe, Principle 6) — REUSED verbatim; the Logs page is the canonical first
 *     consumer the design names.
 *   - 019 `RenderedView` (route · title · cache `tier` · IR nodes) — the page returns one.
 *   - 050 `LogsProvider` — the page's data source (`query` for the table, `tail` for the live mount).
 *
 * Grounding: design §67 (the dashboard is an Ever Zero app rendered from data over the same tiers/cache;
 * the token-gated loopback relay), §15.2 (the provenance-rich entries the table shows), §76.2 (signals
 * a summary row could chart). Spec 050 FR-022..FR-025 (and FR-007, FR-013), NFR-001..NFR-003. Constitution Principles 1
 * (facts not code — the page is projected from data + package kit, no UI code in any repo), 2 (Agent
 * renders at request time), 4 (the list/filter views are cached derivations; the live tail is the
 * earned `'live'` tier), 6 (no iframe — the live mount is a DOM stream), 7 (bi-modal — the same page
 * projects to a human table and an agent JSON via 048's `ui-json-api`), 11 (stable `/logs` URL).
 *
 * Self-contained + vendorable: imports nothing from docs/specs and nothing from a vendor. The 048/019/
 * 050 shapes are re-declared opaquely for documentation; the package substitutes the real types.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Re-stated companion shapes (mirror 048 ui-surface.ts / 019 / ./logs-provider.ts; stand-alone).
// ─────────────────────────────────────────────────────────────────────────────

export type Environment = 'production' | 'preview' | 'development';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogSource = 'request' | 'build' | 'runtime' | 'console';

/** A JSON-safe primitive cell value (mirror of 048 `NodeValue`). */
export type NodeValue = string | number | boolean | null;

/** Opaque stand-in for the closed 048 dashboard IR node union (catalog.ts + 048 additions). */
export type DashboardNode = { readonly kind: string };

/**
 * Opaque stand-in for 048 `TableNode` — columns + primitive rows, optional per-row internal route. The
 * Logs page's entries table is one of these. RE-STATED so this file stands alone; the package uses the
 * real 048 type.
 */
export interface TableNode {
  readonly kind: 'table';
  readonly columns: ReadonlyArray<{ readonly key: string; readonly label: string }>;
  readonly rows: ReadonlyArray<Record<string, NodeValue>>;
  readonly rowHref?: ReadonlyArray<string | null>;
  readonly emptyText?: string;
}

/**
 * Opaque stand-in for 048 `LogStreamNode` — a DOM log/console mount over a token-gated loopback socket
 * (NOT an iframe — Principle 6). The Logs page's live tail mounts here. RE-STATED; package uses 048's.
 */
export interface LogStreamNode {
  readonly kind: 'log-stream';
  readonly streamId: string;
  readonly socketUrl: string;
  readonly seed?: readonly string[];
}

/** Opaque stand-in for 019 `RenderedView` — the projected page (route · title · cache tier · IR nodes). */
export interface RenderedView {
  readonly route: string;
  readonly title: string;
  /** `'cached'` for the table/filter view; `'live'` when the live tail mount is present (FR-024, 048). */
  readonly tier: 'cached' | 'live';
  readonly nodes: readonly DashboardNode[];
}

/** Opaque stand-in for `LogEntry` (./log-entry.ts). The package supplies the concrete type. */
export interface LogEntry {
  readonly requestId: string;
  readonly route: string;
  readonly timestamp: string;
  readonly level: LogLevel;
  readonly source: LogSource;
  readonly deploymentId?: string;
  readonly env?: Environment;
  readonly message?: string;
}

/** Opaque stand-in for `LogQuery` (./logs-provider.ts) — the filter the page builds from its chips. */
export interface LogQuery {
  readonly project?: string;
  readonly deployment?: string;
  readonly level?: LogLevel;
  readonly source?: LogSource;
  readonly since?: string;
  readonly until?: string;
  readonly follow?: boolean;
  readonly limit?: number;
  /** FR-028 — `true` keeps only degraded entries, `false` only clean ones. */
  readonly degraded?: boolean;
}

/** Opaque stand-in for `LogsProvider` (./logs-provider.ts). */
export interface LogsProvider {
  query(q: LogQuery): Promise<readonly LogEntry[]>;
  tail(q: LogQuery): AsyncIterable<LogEntry>;
}

/**
 * Opaque stand-in for the 048 `ProviderRef` shape (mirror of `LogsProviderRef` in ./logs-provider.ts).
 * The page passes THIS to `ctx.resolve(ref)` to reach its own provider data (048 FR-032).
 */
export interface ProviderRef<T> {
  readonly id: string;
  readonly __provided?: () => T;
}

/** The canonical logs-provider ref the page resolves (mirror of ./logs-provider.ts `LogsProviderRef`). */
export const LogsProviderRef: ProviderRef<LogsProvider> = { id: 'ever.logs' };

/**
 * Opaque stand-in for 048 `PageContext` — what a `DashboardPage.render` receives. The load-bearing
 * members the Logs page needs: the parsed query-string filters, the 048 PROVIDER-RESOLUTION accessor
 * `resolve(ref)` (the canonical way a CONTRIBUTED page reaches its own provider data — 048 FR-032), and
 * the `socketUrl` helper that builds a TOKEN-GATED loopback URL for the live mount (so the page never
 * constructs an off-box or un-gated socket — Principle 6/9, §67).
 *
 * The Logs page resolves its data via `ctx.resolve(LogsProviderRef)` — populated by the 048
 * `PageDataResolver` immediately before `project(ctx)` under `@ever-zero/plugin-logs`'s least-privilege grant
 * — NOT from the whole-workspace `ctx.data` (the framework's logs data does not live in `ctx.data`).
 */
export interface PageContext {
  /** The current project name (the single-project page; the platform passes each project). */
  readonly project: string;
  /** Parsed query-string filter params (`?level=warn&source=console&deployment=…&since=…&until=…`). */
  readonly params: Readonly<Record<string, string | undefined>>;
  /**
   * The 048 provider-resolution accessor (048 FR-032). The Logs page calls `ctx.resolve(LogsProviderRef)`
   * to obtain its bound {@link LogsProvider}; an UNBOUND/ungranted ref returns `undefined`, and the page
   * renders its honest empty state (`table.emptyText`) — never a hard "not provisioned" error (FR-013).
   * This is the canonical data path for a CONTRIBUTED page; `ctx.data` is NOT used (logs data is not in it).
   */
  resolve<T>(ref: ProviderRef<T>): T | undefined;
  /**
   * Build a token-gated loopback socket URL for a stream id (the 048 helper). The Logs page MUST use
   * THIS to populate `LogStreamNode.socketUrl` — never a hand-built or foreign URL (NFR-006, §67).
   */
  socketUrl(streamId: string): string;
}

// ─────────────────────────────────────────────────────────────────────────────
// The Logs filter — parsed from the query string, shared by the table + the live mount.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The decoded filter state of the Logs page — the chips the user sees, parsed from `PageContext.params`
 * into a typed shape and passed straight to {@link LogsProvider.query}/`tail`. Parsing MUST be total:
 * an unknown `level`/`source` value is dropped (treated as "no filter"), never an error (FR-025).
 */
export interface LogsFilter {
  readonly level?: LogLevel;
  readonly source?: LogSource;
  readonly deployment?: string;
  readonly since?: string;
  readonly until?: string;
  /** Whether the live tail is requested (the `?follow=1` chip → the `'live'` tier + `LogStreamNode`). */
  readonly follow?: boolean;
}

/** The stable columns the entries table projects from each {@link LogEntry} (FR-024). */
export const LOG_TABLE_COLUMNS = [
  { key: 'timestamp', label: 'Time' },
  { key: 'level', label: 'Level' },
  { key: 'source', label: 'Source' },
  { key: 'route', label: 'Route' },
  { key: 'deploymentId', label: 'Deployment' },
  { key: 'message', label: 'Message' },
  // FR-028 — the degradation kinds, comma-separated (empty when clean). APPENDED: indices unchanged.
  { key: 'degradation', label: 'Degraded' },
] as const;

// ─────────────────────────────────────────────────────────────────────────────
// LogsPage — the 048 DashboardPage for `/logs`.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The Logs page — an 048 `DashboardPage` registered at the stable route `/logs` (Principle 11). It
 * renders as an Ever Zero app (Principle 1/2): it projects the resolved {@link LogsProvider} data into 048 IR
 * nodes — a {@link TableNode} of entries + (when following) a {@link LogStreamNode} live mount + filter
 * affordances — and returns a 019 {@link RenderedView}. No web framework, no UI code in any repo.
 *
 * CACHE-FIRST (Principle 4, FR-024): the default (non-follow) view is `tier: 'cached'` — a deterministic
 * derivation of the persisted store via `provider.query`. Only when `follow` is requested does the page
 * become `tier: 'live'` and add the `LogStreamNode` that tails `provider.tail` over the token-gated
 * socket. A live tail is the earned exception, not the default.
 *
 * CONTRIBUTED VIA 048 (FR-027): this page is registered through the 048 `UiSurfacePoint` from
 * `@ever-zero/plugin-logs` (AFTER the built-ins, with `nav.group = 'Observability'` / `nav.label = 'Logs'`),
 * so `0 ui` routes `/logs`, the nav shows it, and `…/pages` lists it — it is a routed/seen page, not a
 * bare IR builder.
 *
 * DEGRADES CLEANLY (FR-013): with no provider (`ctx.resolve(LogsProviderRef)` → `undefined`, an
 * unbound/ungranted ref per 048 FR-032), `render` returns a usable "logs not configured" view (an empty
 * `TableNode` with `emptyText` + guidance), never throws. With a provider but zero matches, an empty
 * table with `emptyText` (a usable first-run state), never a blank or broken page.
 *
 * SAFE BY CONSTRUCTION: log `message`/`attributes` are rendered as INERT text (Principle 5/6 — never
 * executed, never an iframe); a secret-shaped value arriving in an entry is already masked by the store
 * (NFR-004). The live socket is loopback + token-gated via `PageContext.socketUrl` only (NFR-006).
 */
export interface LogsPage {
  /** Stable page id (the 048 registration key) — MUST be `'logs'`. */
  readonly id: 'logs';
  /** Stable route — MUST be `'/logs'` (Principle 11). */
  readonly route: '/logs';
  /** Human title for the page chrome. */
  readonly title: string;
  /**
   * Nav placement for the 048 chrome (`{ group, label }`). The shipped value is
   * `{ group: 'Observability', label: 'Logs' }` so the contributed page appears in the nav group 048
   * composes into every view (FR-027, 048 FR-010/FR-033).
   */
  readonly nav?: { readonly group: string; readonly label: string };
  /**
   * Project the page. Parses {@link PageContext.params} into a {@link LogsFilter}, resolves its provider
   * via `ctx.resolve(LogsProviderRef)`, queries it (or degrades to `table.emptyText` when unbound),
   * builds the entries {@link TableNode} + the optional live {@link LogStreamNode} + filter controls,
   * and returns the 019 {@link RenderedView} with the correct cache `tier`. MUST be deterministic for a
   * fixed `(filter, store snapshot)` (Principle 3) and MUST NOT throw on a missing provider / empty
   * result (FR-013). (048 names this projector `project(ctx)`; `render` is its 050 alias.)
   */
  render(ctx: PageContext): Promise<RenderedView>;
}

/**
 * The 048 `UiSurfaceContribution` `@ever-zero/plugin-logs` registers through `UiSurfacePoint` from its
 * `register(reg)` (FR-027). The registry folds `pages` in AFTER the built-ins under the plugin's grant,
 * so `/logs` routes + appears in the nav + lists in `…/pages`. Mirror of the 048 type; the package uses
 * the real one.
 */
export interface UiSurfaceContribution {
  /** The contributing plugin id — MUST be `'@ever-zero/plugin-logs'`. */
  readonly plugin: '@ever-zero/plugin-logs';
  /** The pages contributed — `[LogsPage]`. */
  readonly pages: readonly LogsPage[];
}

/**
 * Parse `PageContext.params` into a typed {@link LogsFilter} (the page's filter chips). Total + pure:
 * an unknown `level`/`source` is dropped; an unparseable `since`/`until` is dropped; no throw (FR-025).
 * The package supplies the body; this declares the seam so the page + tests line up.
 */
export type ParseLogsFilter = (params: Readonly<Record<string, string | undefined>>) => LogsFilter;

/**
 * Project a `LogEntry[]` into the entries {@link TableNode} (the table half of the page). Pure +
 * deterministic; columns are {@link LOG_TABLE_COLUMNS}; rows are primitive cells; `emptyText` is set
 * for a usable empty state; a row MAY carry a `rowHref` to the entry's request/deployment detail.
 */
export type ProjectLogTable = (entries: readonly LogEntry[], filter: LogsFilter) => TableNode;

// INVARIANTS (covered by contract tests):
// I1. STABLE-ROUTE — `LogsPage.route` is exactly `'/logs'` and `id` is `'logs'`; the page registers via
//     the 048 surface like any contributed page, never overriding a built-in route (Principle 11, 048 I3).
// I2. RENDERED-AS-EVER-APP — `render` returns a 019 `RenderedView` built ONLY from `LogsProvider` data +
//     048 IR nodes (`TableNode`/`LogStreamNode`/filter affordances); no UI code is read from any data
//     repo and no web framework is used (Principles 1, 2; NFR-001/NFR-002).
// I3. CACHE-FIRST-TIER — the default (non-follow) view is `tier: 'cached'` (a `provider.query`
//     derivation); the `'live'` tier + the `LogStreamNode` appear ONLY when `follow` is requested
//     (Principle 4, FR-024).
// I4. NO-IFRAME — the live mount is an 048 `LogStreamNode` (DOM stream over a token-gated loopback
//     socket via `PageContext.socketUrl`), never an iframe; `assertNoIframe(view.nodes)` passes
//     (Principle 6, FR-022).
// I5. DEGRADES-CLEAN — no provider (`ctx.resolve(LogsProviderRef)` → `undefined`) ⇒ a "logs not
//     configured" view (an empty `TableNode` with `emptyText`); zero matches ⇒ an empty table with
//     `emptyText`; neither throws (FR-013, NFR-005, 048 FR-032).
// I9. CONTRIBUTED-VIA-048 — the page is contributed through the 048 `UiSurfacePoint` as
//     `{ plugin: '@ever-zero/plugin-logs', pages: [LogsPage] }` (registered AFTER the built-ins, with
//     `nav: { group: 'Observability', label: 'Logs' }`), so `0 ui` routes `/logs`, the composed nav
//     shows it, and `GET /_ever/api/v1/pages` lists it with `plugin: '@ever-zero/plugin-logs'`; it is a
//     routed/seen page, never a bare IR builder (FR-027, 048 FR-003/FR-024/FR-033).
// I10. RESOLVES-OWN-PROVIDER — `render` reads entries via `ctx.resolve(LogsProviderRef)` (the 048
//     `PageDataResolver` seam), NOT the whole-workspace `ctx.data`; an unbound ref yields the page's
//     honest empty state, never a hard "not provisioned" error (FR-027, 048 FR-032).
// I6. TOTAL-FILTER-PARSE — `parseLogsFilter` drops unknown/unparseable params (never throws); an
//     unfiltered page is valid and shows the most-recent window (FR-025).
// I7. INERT-CONTENT — entry `message`/`attributes` render as inert text; no log content is executed and
//     no secret value is shown (a masked store value stays masked) (Principles 5, 6, 9; NFR-004).
// I8. BI-MODAL — the same page projects to a human table (this contract) AND an agent JSON view via
//     048's `ui-json-api` from the SAME `RenderedView`/entries — no separately-authored shape
//     (Principle 7, FR-007 of 050).
