/**
 * render-deployments — the pure data → IR projectors for the Deployments dashboard surfaces
 * (049-deployments FR-014/FR-015/FR-016/FR-021; the in-source vendoring of
 * docs/specs/049-deployments/contracts/deployments-page.ts).
 *
 * Two pure functions over a read-model (Principle 1/3 — same input ⇒ same view, cacheable,
 * golden-snapshottable; NFR-002):
 *   - {@link projectDeploymentsList}: per-env `metric` summary tiles + the current-production
 *     tone-coded `badge` + a `table` of deployments newest-first (each row linking to
 *     `/deployments/<id>`), `tier: cached` (a deterministic store derivation, NFR-003). An empty
 *     history renders the table's `emptyText` — a usable first-run state, never a blank page
 *     (FR-004/FR-016).
 *   - {@link projectDeploymentDetail}: a `detail-list` of the deployment's fields + the TWO
 *     tone-coded `badge`s (lifecycle AND url — separate axes, FR-021) + inspect metadata + a
 *     `log-stream` mount over the token-gated loopback socket, `tier: live` (NFR-003). NEVER an
 *     iframe (Principle 6, NFR-007).
 *
 * KINDS DISCIPLINE (049 I1): only EXISTING catalog kinds are emitted — the 048-added
 * `table`/`metric`/`log-stream` plus the PRE-EXISTING `badge`/`heading`/`grid`/`section`/
 * `detail-list`/`alert`/`field`. NO new kind; `status-badge` is NOT redefined.
 */

import { RenderTier } from './render-dashboard.js';
import type { RenderedView } from './render-dashboard.js';
import type { DashboardNode, NodeValue, TableNode } from './kit/catalog.js';
import { lifecycleBadge, urlBadge, urlCellText } from './deployment-badges.js';

// ─────────────────────────────────────────────────────────────────────────────
// Read-model shapes (vendored mirrors of the 049 contract; the CLI's canonical `Deployment`
// union is a structural superset — "vendored, not imported", CLAUDE.md Known Gotchas).
// ─────────────────────────────────────────────────────────────────────────────

export type DeploymentEnvironment = 'production' | 'preview' | 'development';

/** The NEW build-lifecycle axis (049 FR-008) — orthogonal to the url-knowledge state. */
export type DeploymentLifecycleStatus =
  | 'queued'
  | 'building'
  | 'ready'
  | 'error'
  | 'canceled'
  | 'unknown';

/** The fields the projectors read from a persisted deployment row (a loose structural mirror). */
export interface DeploymentRecordView {
  readonly id: string;
  readonly env: DeploymentEnvironment;
  readonly target: string;
  readonly status: DeploymentLifecycleStatus;
  /** Present ONLY when actually known (the honesty rule, NFR-006). */
  readonly url?: string;
  readonly createdAt: string;
  readonly readyAt?: string;
  readonly source: 'cli' | 'console';
  readonly aliasedAs?: readonly string[];
  readonly render: { readonly id: string; readonly commit: string };
  readonly provisioning?:
    | { readonly status: 'provisioned'; readonly url: string }
    | { readonly status: 'pending'; readonly reason: string };
}

/** The per-environment current pointer (049 FR-010/FR-018). */
export interface CurrentDeploymentPointerView {
  readonly env: DeploymentEnvironment;
  readonly current: DeploymentRecordView | null;
  readonly latest: DeploymentRecordView | null;
  readonly rolledBack: boolean;
}

/** The read-model the list page projects FROM (resolved via the 048 `ctx.resolve` seam). */
export interface DeploymentsReadModel {
  readonly project: string;
  /** Deployments newest-first. MAY be empty (a first-run state, FR-004). */
  readonly deployments: readonly DeploymentRecordView[];
  readonly current: readonly CurrentDeploymentPointerView[];
}

/** The read-model for the detail view — one deployment + optional inspect metadata + log seed. */
export interface DeploymentDetailReadModel {
  readonly deployment: DeploymentRecordView;
  readonly inspect?: {
    readonly routes: readonly string[];
    readonly tierMix: Readonly<Record<string, number>>;
    readonly resolvedProviders: Readonly<Record<string, string>>;
  };
  readonly logSeed?: readonly string[];
}

/** Canonical stable routes (Principle 11, 049 NFR-004). */
export const DEPLOYMENTS_ROUTE = '/deployments' as const;
/** `/deployments/<id>` — the first capture group is the (percent-encoded) deployment id. */
export const DEPLOYMENT_DETAIL_ROUTE_PATTERN = /^\/deployments\/([^/]+)$/;

/** The honest empty-state text (FR-004/FR-016 — a usable first-run state, never a blank table). */
export const DEPLOYMENTS_EMPTY_TEXT =
  'No deployments yet — run `0 deploy` to record the first one.';

/**
 * The DISTINCT not-configured text (049 FR-016 — the three states must read differently): shown when
 * NO usable `DeploymentsProvider` resolved (unbound / throwing / async port), vs
 * {@link DEPLOYMENTS_EMPTY_TEXT} for a bound-but-empty store. Mirrors the sibling /logs page's
 * `LOGS_NOT_CONFIGURED_TEXT` vs `LOGS_EMPTY_TEXT` distinction and the CLI verb's own two states.
 */
export const DEPLOYMENTS_NOT_CONFIGURED_TEXT =
  'Deployments are not configured — no DeploymentsProvider resolved. Install a deployments backend (or run `0 ui` in a project with recorded deploys).';

// ─────────────────────────────────────────────────────────────────────────────
// The list projector (FR-014/FR-016/FR-021; tier CACHED — NFR-003).
// ─────────────────────────────────────────────────────────────────────────────

/** The deployments table columns — the TWO AXES (`status` and `url`) are SEPARATE cells (FR-021). */
const LIST_COLUMNS: TableNode['columns'] = [
  { key: 'id', label: 'Deployment' },
  { key: 'env', label: 'Environment' },
  { key: 'commit', label: 'Commit' },
  { key: 'status', label: 'Status' },
  { key: 'url', label: 'URL' },
  { key: 'createdAt', label: 'Created' },
  { key: 'source', label: 'Source' },
];

/** Project one deployment into its table row (primitives only; both axes distinct — FR-021). */
function listRow(d: DeploymentRecordView): Readonly<Record<string, NodeValue>> {
  return {
    id: d.id,
    env: d.env,
    commit: d.render.commit,
    status: d.status,
    url: urlCellText(d),
    createdAt: d.createdAt,
    source: d.source,
  };
}

/** The per-env `metric` summary tile: what is currently serving the environment (FR-010). */
function currentMetric(pointer: CurrentDeploymentPointerView): DashboardNode {
  return {
    kind: 'metric',
    label: `${pointer.env} — current`,
    value: pointer.current !== null ? pointer.current.render.commit : 'none',
  };
}

/**
 * Project the deployments read-model into the LIST view (pure; no store write; no iframe).
 * Newest-first rows, per-env `metric` tiles, the current-production state as a tone-coded
 * pre-existing `badge` (a rolled-back production is shown DISTINCTLY — FR-018), and the honest
 * `emptyText` first-run state (FR-004/FR-016). `tier: cached` (NFR-003).
 */
export function projectDeploymentsList(
  model: DeploymentsReadModel,
  options: { readonly emptyText?: string } = {},
): RenderedView {
  const nodes: DashboardNode[] = [{ kind: 'heading', level: 1, text: 'Deployments' }];

  // Per-environment summary tiles (048-added `metric`, composed in a `grid`).
  if (model.current.length > 0) {
    nodes.push({
      kind: 'grid',
      columns: model.current.length >= 3 ? 3 : (model.current.length as 1 | 2),
      items: model.current.map(currentMetric),
    });
  }

  // The current-production pointer state — "rolled back" is shown DISTINCTLY from "latest is live"
  // (FR-018), as the pre-existing tone-coded `badge` kind.
  const production = model.current.find((p) => p.env === 'production');
  if (production?.current) {
    nodes.push(
      production.rolledBack
        ? {
            kind: 'badge',
            tone: 'warn',
            text: `production is serving an older deployment (${production.current.id}) — rolled back`,
          }
        : { kind: 'badge', tone: 'ok', text: 'production is serving the latest ready deployment' },
    );
    // The two-axes state of the CURRENT production deployment — two SEPARATE badges (FR-021).
    nodes.push(lifecycleBadge(production.current), urlBadge(production.current));
  }

  // The history table (048-added `table`): newest-first, each row linking to the stable detail
  // route `/deployments/<id>` (Principle 11 — id percent-encoded).
  nodes.push({
    kind: 'table',
    columns: LIST_COLUMNS,
    rows: model.deployments.map(listRow),
    rowHref: model.deployments.map((d) => `${DEPLOYMENTS_ROUTE}/${encodeURIComponent(d.id)}`),
    // FR-016: a bound-but-empty store shows DEPLOYMENTS_EMPTY_TEXT; the caller overrides with
    // DEPLOYMENTS_NOT_CONFIGURED_TEXT when NO provider resolved (the two states read distinctly).
    emptyText: options.emptyText ?? DEPLOYMENTS_EMPTY_TEXT,
  });

  return {
    route: DEPLOYMENTS_ROUTE,
    title: 'Deployments',
    tier: RenderTier.Cached,
    nodes,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// The detail projector (FR-015/FR-021; tier LIVE — the log-stream mount; NFR-007 no iframe).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Project one deployment's DETAIL view: the two tone-coded axis badges, a `detail-list` of the
 * record's fields (honest url — `pending (<reason>)`, never a fabricated link, NFR-006), the
 * inspect metadata (routes / tier mix / resolved providers) where available, and the live
 * `log-stream` mount over the token-gated loopback socket (NEVER an iframe — Principle 6).
 */
export function projectDeploymentDetail(
  model: DeploymentDetailReadModel,
  ctx: { socketUrl(name: string): string },
): RenderedView {
  const d = model.deployment;
  const route = `${DEPLOYMENTS_ROUTE}/${encodeURIComponent(d.id)}`;

  const rows: { label: string; value: NodeValue; href?: string }[] = [
    { label: 'Deployment', value: d.id },
    { label: 'Environment', value: d.env },
    { label: 'Target', value: d.target },
    { label: 'Render', value: d.render.id },
    { label: 'Commit', value: d.render.commit },
    { label: 'Status', value: d.status },
    // The url row is HONEST: a known url links out; an unknown one is the typed pending state.
    d.url !== undefined && d.url !== ''
      ? { label: 'URL', value: d.url, href: d.url }
      : { label: 'URL', value: urlCellText(d) },
    { label: 'Created', value: d.createdAt },
    { label: 'Ready', value: d.readyAt ?? '—' },
    { label: 'Source', value: d.source },
    { label: 'Aliases', value: d.aliasedAs && d.aliasedAs.length > 0 ? d.aliasedAs.join(', ') : '—' },
  ];

  const nodes: DashboardNode[] = [
    { kind: 'heading', level: 1, text: `Deployment ${d.id}` },
    // TWO badges, TWO axes — lifecycle and url knowledge stay distinct signals (FR-021).
    lifecycleBadge(d),
    urlBadge(d),
    { kind: 'detail-list', rows },
  ];

  if (model.inspect) {
    nodes.push({
      kind: 'section',
      title: 'Inspect',
      body: [
        { kind: 'field', label: 'Routes', value: model.inspect.routes.join(', ') || '—' },
        {
          kind: 'field',
          label: 'Tier mix',
          value:
            Object.entries(model.inspect.tierMix)
              .map(([tier, n]) => `${tier}: ${n}`)
              .join(', ') || '—',
        },
        {
          kind: 'field',
          label: 'Resolved providers',
          value:
            Object.entries(model.inspect.resolvedProviders)
              .map(([ref, name]) => `${ref} → ${name}`)
              .join(', ') || '—',
        },
      ],
    });
  }

  // The live provenance log mount (048-added `log-stream`): a DOM/WebSocket slot over the
  // token-gated loopback socket — NEVER an iframe (Principle 6, NFR-007). Seeded with the
  // one-shot `logs()` drain when the host supplied one.
  nodes.push({
    kind: 'log-stream',
    streamId: d.id,
    socketUrl: ctx.socketUrl(`deploy-logs/${d.id}`),
    ...(model.logSeed !== undefined ? { seed: model.logSeed } : {}),
  });

  return {
    route,
    title: `Deployment ${d.id}`,
    tier: RenderTier.Live,
    nodes,
  };
}
