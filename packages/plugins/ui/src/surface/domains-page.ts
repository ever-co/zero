/**
 * The Domains `DashboardPage` + its `UiSurfaceContribution` (052-domains, FR-019/FR-020/FR-022).
 *
 * The page is CONTRIBUTED through the ever-048 `UiSurfacePoint` from plugin.ts's `register(reg)` —
 * NOT wired by editing serve.ts's router (048 FR-004/FR-006): a `UiSurfaceContribution
 * { plugin: '@ever-zero/plugin-ui', pages: [domains, domain-detail] }` folded into the
 * `DashboardPageRegistry` AFTER the built-ins, carrying `nav: { group: 'Project', label:
 * 'Domains' }` so `serve.ts` composes it into the chrome (048 FR-033) and
 * `GET /_ever/api/v1/pages` lists it with its plugin attribution (048 FR-024) — a real, navigable
 * surface, not a bare IR builder (FR-019).
 *
 * Provider resolution rides 048's `PageContext.resolve(DomainsProviderRef)` / `PageDataResolver`
 * seam (FR-020) — the page resolves ITS OWN provider; `ctx.data` (the workspace model) never
 * carries the domain pool. An unbound/ungranted ref — or a resolved provider without the sync
 * `listSnapshot()` the synchronous dashboard request path needs (the documented `projectPageView`
 * async seam) — degrades to the HONEST EMPTY STATE (`table.emptyText`, 048 FR-032): never a hard
 * "not provisioned" error, never a blank table. The creds-free default provider (FR-018) exposes
 * the snapshot, so the populated render is reachable with zero credentials.
 */

import { DomainsProviderRef } from '@ever-zero/plugin';
import { hasDomainsSnapshot } from '@ever-zero/core';
import type { Domain } from '@ever-zero/core';

import type { DashboardPage, PageContext, UiSurfaceContribution } from '../render/page-registry.js';
import {
  DOMAIN_DETAIL_PATTERN,
  DOMAINS_ROUTE,
  renderDomainDetail,
  renderDomains,
} from '../render/render-domains.js';

/** Re-export the route surface so hosts/tests reference one constant set (NFR-009). */
export { DOMAIN_DETAIL_PATTERN, DOMAINS_ROUTE, DOMAINS_EMPTY_TEXT } from '../render/render-domains.js';

/**
 * Read the domain pool from the page's OWN provider via `ctx.resolve` (FR-020). The synchronous
 * dashboard request path needs the provider's sync `listSnapshot()` (the creds-free default and
 * any local provider expose it); an unbound ref or a snapshot-less (async-only) provider yields
 * the empty pool — the page then renders `table.emptyText`, the honest degradation (048 FR-032).
 */
function poolFrom(ctx: PageContext): ReadonlyArray<Domain> {
  const provider = ctx.resolve(DomainsProviderRef);
  if (hasDomainsSnapshot(provider)) return provider.listSnapshot();
  return [];
}

/** The `/domains` list page (FR-019): cached tier, `Project`-group nav, registry-resolved pool. */
export const domainsPage: DashboardPage = {
  id: 'domains',
  route: DOMAINS_ROUTE,
  title: 'Domains',
  nav: { group: 'Project', label: 'Domains' },
  tier: 'cached',
  project: (ctx) => renderDomains(poolFrom(ctx)),
};

/** The `/domains/<name>` detail page (pattern route; percent-decoded param — NFR-009). */
export const domainDetailPage: DashboardPage = {
  id: 'domain-detail',
  route: { pattern: DOMAIN_DETAIL_PATTERN },
  title: 'Domain',
  tier: 'cached',
  project: (ctx) => {
    const name = (ctx.param ?? '').toLowerCase();
    const domain = poolFrom(ctx).find((d) => d.name === name);
    return renderDomainDetail(name, domain);
  },
};

/**
 * The plugin's 052 contribution, registered on the kernel's `UiSurfacePoint` from `register(reg)`
 * (plugin.ts) and folded into the page registry AFTER the built-ins (048 FR-004; 052 FR-019).
 */
export const domainsSurfaceContribution: UiSurfaceContribution = {
  plugin: '@ever-zero/plugin-ui',
  pages: [domainsPage, domainDetailPage],
};
