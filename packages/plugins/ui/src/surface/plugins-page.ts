/**
 * plugins-page — the "Plugins / Integrations" `DashboardPage`s + their `UiSurfaceContribution`
 * (053-plugin-management T031; FR-024/FR-026/FR-027/FR-028/FR-029; 048 FR-004/FR-024/FR-032).
 *
 * CONTRIBUTED through the ever-048 `UiSurfacePoint` from plugin.ts's `register(reg)` — NOT wired
 * by editing serve.ts's router: a `UiSurfaceContribution { plugin: '@ever-zero/plugin-ui', pages }`
 * folded into the `DashboardPageRegistry` AFTER the built-ins, carrying
 * `nav: { group: 'Project', label: 'Plugins' }` so `0 ui` ROUTES `/plugins`, composes it into the
 * nav chrome (048 FR-033), and `GET /_ever/api/v1/pages` lists it (048 FR-024). `tier: 'cached'`
 * — the census is a deterministic manifest+selection derivation (048 FR-008, Principle 4).
 *
 * DATA rides 048's `PageContext.resolve(PluginAdminProviderRef)` / `PageDataResolver` seam
 * (FR-029) — the page resolves ITS OWN provider, never the whole-workspace `ctx.data`.
 * Capability-honest degradation (048 FR-032):
 *   - the creds-free local default (`createLocalPluginAdmin`, `provides[PluginAdminProviderRef]`
 *     — FR-028) exposes the SYNC `listSnapshot()` seam (the Domains/Secrets precedent), so the
 *     synchronous dashboard request path renders the REAL census;
 *   - an async-only `list`-capable provider, an unbound ref, or a throwing provider all degrade
 *     to the SAME honest `table.emptyText` first-run state (FR-026) — never a hard
 *     "not provisioned" error, never a blank table.
 */

import { PluginAdminProviderRef } from '@ever-zero/plugin-admin';
import type { InstalledPlugin } from '@ever-zero/plugin-admin';

import type { DashboardPage, PageContext, UiSurfaceContribution } from '../render/page-registry.js';
import {
  PLUGIN_DETAIL_ROUTE_PATTERN,
  PLUGINS_ROUTE,
  PLUGINS_TITLE,
  projectPluginDetail,
  projectPluginNotFound,
  projectPluginsList,
} from '../render/render-plugins.js';

export { PLUGIN_DETAIL_ROUTE_PATTERN, PLUGINS_EMPTY_TEXT, PLUGINS_ROUTE, PLUGINS_TITLE } from '../render/render-plugins.js';

/** The sync census seam the creds-free local admin exposes (the Domains/Secrets precedent). */
export interface PluginsSnapshotCapable {
  listSnapshot(): readonly InstalledPlugin[];
}

/** Structural check: does the resolved provider expose the sync `listSnapshot()` seam? */
export function hasPluginsSnapshot(provider: unknown): provider is PluginsSnapshotCapable {
  return (
    provider !== null &&
    typeof provider === 'object' &&
    typeof (provider as PluginsSnapshotCapable).listSnapshot === 'function'
  );
}

/** Resolve the census SYNCHRONOUSLY, degrading every failure mode to `[]` (048 FR-032). */
function syncCensus(ctx: PageContext): readonly InstalledPlugin[] {
  const provider = ctx.resolve(PluginAdminProviderRef);
  if (provider === undefined || !hasPluginsSnapshot(provider)) return [];
  try {
    const out = provider.listSnapshot();
    return Array.isArray(out) ? out : [];
  } catch {
    return []; // a throwing provider degrades exactly like an unbound one (048 FR-032).
  }
}

/**
 * The `/plugins` LIST page (FR-024/FR-027): cached tier, `Project`-group nav, registry-resolved
 * provider. An empty/unresolvable census renders the FR-026 `emptyText` first-run state.
 */
export const pluginsPage: DashboardPage = {
  id: 'plugins',
  route: PLUGINS_ROUTE,
  title: PLUGINS_TITLE,
  nav: { group: 'Project', label: PLUGINS_TITLE },
  tier: 'cached',
  project: (ctx: PageContext) => projectPluginsList(syncCensus(ctx)),
};

/**
 * The `/plugins/<name>` DETAIL page (NFR-010 stable routes): the percent-decoded first capture
 * group names the plugin; an unknown name renders the honest not-found view (never a crash).
 */
export const pluginDetailPage: DashboardPage = {
  id: 'plugin-detail',
  route: { pattern: PLUGIN_DETAIL_ROUTE_PATTERN },
  title: PLUGINS_TITLE,
  tier: 'cached',
  project: (ctx: PageContext) => {
    const name = ctx.param ?? '';
    const plugin = syncCensus(ctx).find((p) => p.name === name);
    return plugin !== undefined
      ? projectPluginDetail(plugin, ctx.route)
      : projectPluginNotFound(name, ctx.route);
  },
};

/**
 * The plugin's 053 contribution, registered on the kernel's `UiSurfacePoint` from `register(reg)`
 * (plugin.ts) and folded into the page registry AFTER the built-ins (048 FR-004; 053 FR-027).
 */
export const pluginsSurfaceContribution: UiSurfaceContribution = {
  plugin: '@ever-zero/plugin-ui',
  pages: [pluginsPage, pluginDetailPage],
};
