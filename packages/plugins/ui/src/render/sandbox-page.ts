/**
 * The "Sandbox" `DashboardPage` + its `UiSurfaceContribution` (054-server-sandbox-providers,
 * FR-014/FR-015/FR-016/FR-018, NFR-002; 048 FR-003/004/010/032/033).
 *
 * The page is CONTRIBUTED through the ever-048 `UiSurfacePoint` from plugin.ts's `register(reg)` —
 * NOT wired by editing serve.ts's router: a `UiSurfaceContribution { plugin: '@ever-zero/plugin-ui',
 * pages: [sandboxPage] }` folded into the `DashboardPageRegistry` AFTER the built-ins, carrying
 * `nav: { group: 'Project', label: 'Sandbox' }` so `serve.ts` composes it into the chrome
 * (048 FR-033) and `GET /_ever/api/v1/pages` lists it with its plugin attribution (048 FR-024) —
 * a real, navigable surface, not a bare IR builder (FR-014). `tier: 'cached'` — the view is
 * deterministic from value-free backend metadata (048 FR-008).
 *
 * Data rides 048's `PageContext.resolve(SandboxProviderRef)` / `PageDataResolver` seam (FR-015) —
 * the page resolves ITS OWN provider. Capability-honest degradation (048 FR-032):
 *   - a resolved `SandboxProvider` → the ACTIVE backend (`node:vm` for the OSS floor) badge + the
 *     available-backend `table` (the `isCommercialOptInBackend` OSS/commercial flag per row);
 *   - an unbound/ungranted ref → the HONEST EMPTY STATE `table.emptyText` (FR-016 — "no sandbox
 *     provider resolved — default node:vm"; the shipped provisional copy, routed to Governance) —
 *     NON-BLANK, never a hard "not provisioned" error.
 * The managed-mode access token appears BY NAME + MASKED only (a `key-value` row whose value IS
 * the redacted placeholder) — a value NEVER crosses this page (NFR-002; 048 FR-014). Kinds: ONLY
 * 048-added (`table`/`key-value`) + pre-existing base kinds — nothing invented (FR-018).
 */

import { SandboxProviderRef } from '@ever-zero/plugin';
import type { SandboxProvider } from '@ever-zero/core';
import { DEFAULT_SERVER_SANDBOX_BACKEND, isCommercialOptInBackend } from '@ever-zero/core';

import type {
  BadgeNode,
  DashboardNode,
  KeyValueNode,
  SectionNode,
  TableNode,
} from './kit/catalog.js';
import { MASKED_VALUE_PLACEHOLDER } from './kit/catalog.js';
import { RenderTier } from './render-dashboard.js';
import type { RenderedView } from './render-dashboard.js';
import type { DashboardPage, PageContext, UiSurfaceContribution } from './page-registry.js';

/** The stable page route (Principle 11). */
export const SANDBOX_ROUTE = '/sandbox';

/** The page title / nav label ("Sandbox", FR-014). */
export const SANDBOX_TITLE = 'Sandbox';

/**
 * The honest empty state when the ref is unbound/ungranted (FR-016, 048 FR-032).
 * [NEEDS CLARIFICATION FR-016 — this exact copy is the shipped provisional default, routed to
 * Governance.]
 */
export const SANDBOX_EMPTY_TEXT = 'no sandbox provider resolved — default node:vm';

/**
 * The documented backend rows the availability table renders (the `ServerSandboxBackend` union's
 * NAMED members). Vendor names are legitimate HERE: this is descriptive selection metadata (the
 * same posture as the core union), not a wire — the ACTIVE backend still comes exclusively from
 * the resolved provider.
 */
const KNOWN_BACKENDS: readonly string[] = [
  'node:vm',
  'quickjs-wasm',
  'ses',
  'isolated-vm',
  'e2b',
  'agentos',
  'vercel-sandbox',
];

/** What the page knows about the ACTIVE provider — backend metadata only, never a credential. */
export interface SandboxBackendInfo {
  /** Whether the `SandboxProviderRef` ref resolved at all (unbound ⇒ the honest empty state). */
  readonly resolved: boolean;
  /** The active backend the resolved provider reports (`node:vm` for the OSS floor). */
  readonly backend?: string;
  /** The BY-NAME managed-mode token reference, when the provider advertises one (NEVER a value). */
  readonly managedTokenName?: string;
}

/** Derive the value-free backend info the badge/table render from a resolved provider. */
export function backendInfoOf(provider: SandboxProvider | undefined): SandboxBackendInfo {
  if (provider === undefined) return { resolved: false };
  // An optional structural marker a managed-mode provider MAY carry — the token NAME only.
  const tokenName = (provider as { managedTokenName?: unknown }).managedTokenName;
  return {
    resolved: true,
    backend: String(provider.backend),
    ...(typeof tokenName === 'string' && tokenName.length > 0
      ? { managedTokenName: tokenName }
      : {}),
  };
}

/** The active-backend badge (FR-015): the resolved backend, or the honest unbound state. */
export function activeBackendBadge(info: SandboxBackendInfo): BadgeNode {
  return {
    kind: 'badge',
    tone: info.resolved ? 'ok' : 'warn',
    text: info.resolved
      ? `active backend: ${info.backend}`
      : `no provider resolved — default ${DEFAULT_SERVER_SANDBOX_BACKEND}`,
  };
}

/**
 * The available-backend `table` (FR-015/FR-018): one row per documented backend with the
 * `isCommercialOptInBackend` flag + its status relative to the resolved provider. When the ref is
 * unbound the table renders EMPTY with the honest `emptyText` (FR-016) — never a hard error.
 */
export function backendsTable(info: SandboxBackendInfo): TableNode {
  const rows = info.resolved
    ? KNOWN_BACKENDS.map((backend) => ({
        backend,
        license: isCommercialOptInBackend(backend) ? 'commercial (opt-in only)' : 'OSS',
        status:
          backend === info.backend
            ? 'active'
            : backend === DEFAULT_SERVER_SANDBOX_BACKEND
              ? 'default floor'
              : 'opt-in',
      }))
    : [];
  return {
    kind: 'table',
    columns: [
      { key: 'backend', label: 'Backend' },
      { key: 'license', label: 'License' },
      { key: 'status', label: 'Status' },
    ],
    rows,
    emptyText: SANDBOX_EMPTY_TEXT,
  };
}

/** The managed-mode token row — BY NAME + MASKED, the value IS the placeholder (NFR-002). */
export function managedTokenKeyValue(tokenName: string): KeyValueNode {
  return {
    kind: 'key-value',
    rows: [{ key: tokenName, value: MASKED_VALUE_PLACEHOLDER, masked: true }],
  };
}

/** The selection how-to section: switching backends is ONE declarative ever.yml line (NFR-006). */
function selectionSection(): SectionNode {
  return {
    kind: 'section',
    title: 'Server sandbox backend',
    description:
      'Exactly one backend wins per environment — select it in ever.yml (`sandbox: <id>`). ' +
      'The OSS node:vm bounded isolate is the locked default; a commercial backend is opt-in only.',
    body: [],
  };
}

/**
 * Project the `/sandbox` view (FR-015/FR-016): heading + selection section + the active-backend
 * badge + the availability table (or the honest `emptyText` first-run state) + the masked by-name
 * managed token row when one is advertised. Deterministic from value-free inputs — `cached` tier.
 */
export function renderSandbox(info: SandboxBackendInfo): RenderedView {
  const nodes: DashboardNode[] = [
    { kind: 'heading', level: 1, text: SANDBOX_TITLE },
    {
      kind: 'text',
      text:
        'Gate-cleared server-tier code runs inside the selected sandbox backend — egress-firewalled, ' +
        'resource-bounded, torn down after the run. A breach is reported as terminated, never trusted.',
    },
    selectionSection(),
    activeBackendBadge(info),
    backendsTable(info),
    ...(info.managedTokenName ? [managedTokenKeyValue(info.managedTokenName)] : []),
  ];
  return { route: SANDBOX_ROUTE, title: SANDBOX_TITLE, tier: RenderTier.Cached, nodes };
}

/**
 * The `/sandbox` page (FR-014): cached tier, `Project`-group nav, registry-resolved provider via
 * 048's `PageContext.resolve(SandboxProviderRef)` / `PageDataResolver`. An unbound/ungranted ref
 * degrades to the honest `table.emptyText` empty state — non-blank, never a hard error (FR-016).
 */
export const sandboxPage: DashboardPage = {
  id: 'sandbox',
  route: SANDBOX_ROUTE,
  title: SANDBOX_TITLE,
  nav: { group: 'Project', label: SANDBOX_TITLE },
  tier: 'cached',
  project: (ctx: PageContext) => renderSandbox(backendInfoOf(ctx.resolve(SandboxProviderRef))),
};

/**
 * The plugin's 054 contribution, registered on the kernel's `UiSurfacePoint` from `register(reg)`
 * (plugin.ts) and folded into the page registry AFTER the built-ins (048 FR-004; 054 FR-014).
 */
export const sandboxSurfaceContribution: UiSurfaceContribution = {
  plugin: '@ever-zero/plugin-ui',
  pages: [sandboxPage],
};
