/**
 * The "Ever Zero Secrets" `DashboardPage` + its `UiSurfaceContribution` (051-secrets-providers,
 * FR-019/FR-020/FR-021; 048 FR-003/004/010/032/033).
 *
 * The page is CONTRIBUTED through the ever-048 `UiSurfacePoint` from plugin.ts's `register(reg)` —
 * NOT wired by editing serve.ts's router: a `UiSurfaceContribution { plugin: '@ever-zero/plugin-ui',
 * pages: [secretsPage] }` folded into the `DashboardPageRegistry` AFTER the built-ins, carrying
 * `nav: { group: 'Project', label: 'Ever Zero Secrets' }` so `serve.ts` composes it into the chrome
 * (048 FR-033) and `GET /_ever/api/v1/pages` lists it with its plugin attribution (048 FR-024) —
 * a real, navigable surface, not a bare IR builder (FR-019). `tier: 'cached'` — the view is
 * deterministic from value-free `SecretMeta`/`SecretDescriptor` data (048 FR-008).
 *
 * Data rides 048's `PageContext.resolve(SecretsProviderRef)` / `PageDataResolver` seam (FR-020) —
 * the page resolves ITS OWN provider; `ctx.data` never carries secrets. Capability-honest
 * degradation (048 FR-032):
 *   - a `list`-capable winner with the sync `listSnapshot()` (the creds-free `ever` sealed store —
 *     the synchronous dashboard request path's seam, exactly the Domains precedent) → REAL masked
 *     `SecretMeta[]`, a non-blank render (FR-021);
 *   - an async-only `list`-capable winner → an async projection (`projectPageView`'s documented
 *     async seam);
 *   - a `get`/`has`-only winner (the FR-001 env default) OR an unbound/ungranted ref → the HONEST
 *     EMPTY STATE `table.emptyText` + the value-free descriptor form — never a hard error, never
 *     a blank (FR-020).
 * NEVER a value in the IR: the projection consumes value-free inputs only (NFR-002).
 */

import { SecretsProviderRef } from '@ever-zero/plugin';
import type { SecretsMeta, SecretsProvider } from '@ever-zero/plugin';

import type { DashboardPage, PageContext, UiSurfaceContribution } from './page-registry.js';
import { renderSecrets, SECRETS_ROUTE, SECRETS_TITLE } from './render-secrets.js';
import type { SecretsBackendInfo } from './render-secrets.js';

/** Re-export the route surface so hosts/tests reference one constant set. */
export { SECRETS_ROUTE, SECRETS_TITLE, SECRETS_EMPTY_TEXT } from './render-secrets.js';

/** The sync names+metadata snapshot seam (the Domains `listSnapshot` precedent, FR-021). */
export interface SecretsSnapshotCapable {
  listSnapshot(scope?: unknown): readonly SecretsMeta[];
}

/** Structural check: does the resolved provider expose the sync `listSnapshot()` seam? */
export function hasSecretsSnapshot(
  provider: unknown,
): provider is SecretsProvider & SecretsSnapshotCapable {
  return (
    provider !== null &&
    typeof provider === 'object' &&
    typeof (provider as SecretsSnapshotCapable).listSnapshot === 'function'
  );
}

/** Derive the value-free backend info the switcher/table render from (provenance, capability). */
function backendInfoOf(provider: SecretsProvider | undefined): SecretsBackendInfo {
  if (provider === undefined) return { source: 'unbound', canList: false };
  const canList = typeof provider.list === 'function' || hasSecretsSnapshot(provider);
  // A `list`-capable winner is a real backend plugin; a `get`/`has`-only winner is the FR-001
  // env-default shape. The optional structural `selectionId` marker names the selection.
  const selected = (provider as { selectionId?: unknown }).selectionId;
  return {
    source: canList ? 'plugin' : 'env-default',
    canList,
    ...(typeof selected === 'string' ? { selected } : {}),
  };
}

/**
 * The `/secrets` page (FR-019): cached tier, `Project`-group nav, registry-resolved backend.
 * Sync when the winner exposes `listSnapshot()` (the creds-free default) or cannot list at all;
 * async only for an async-only `list` backend (the documented `projectPageView` seam).
 */
export const secretsPage: DashboardPage = {
  id: 'secrets',
  route: SECRETS_ROUTE,
  title: SECRETS_TITLE,
  nav: { group: 'Project', label: SECRETS_TITLE },
  tier: 'cached',
  project: (ctx: PageContext) => {
    const provider = ctx.resolve(SecretsProviderRef);
    const backend = backendInfoOf(provider);
    if (provider !== undefined && hasSecretsSnapshot(provider)) {
      // The sync snapshot path — the creds-free `ever` store renders REAL masked data (FR-021).
      return renderSecrets(provider.listSnapshot(), [], backend);
    }
    if (provider !== undefined && typeof provider.list === 'function') {
      // Async-only list-capable backend: an async projection (the documented seam).
      return provider.list().then((metas) => renderSecrets(metas, [], backend));
    }
    // No list capability / unbound ref: the honest empty state (FR-020, 048 FR-032).
    return renderSecrets([], [], backend);
  },
};

/**
 * The plugin's 051 contribution, registered on the kernel's `UiSurfacePoint` from `register(reg)`
 * (plugin.ts) and folded into the page registry AFTER the built-ins (048 FR-004; 051 FR-019).
 */
export const secretsSurfaceContribution: UiSurfaceContribution = {
  plugin: '@ever-zero/plugin-ui',
  pages: [secretsPage],
};
