/**
 * Contract: deployments-page
 * Feature: 049-deployments (a Deployments control surface for a single project's UI plugin)
 *
 * The dashboard-side seam: the Deployments `DashboardPage` (registered through the spec 048
 * `UiSurfacePoint`) + its detail view, projecting the `Deployment` history into the SHARED IR node
 * kinds — the 048-added `table`/`metric`/`log-stream` PLUS the PRE-EXISTING `badge`/`status-badge`
 * catalog kinds — so this feature invents no new node kind. (Spec 048 added exactly five kinds:
 * `nav`/`table`/`key-value`/`log-stream`/`metric`; `badge` and `status-badge` are PRE-EXISTING in
 * catalog.ts, NOT 048 additions.) The page resolves ITS provider via the 048 `PageContext`
 * provider-resolution seam (`ctx.resolve(DeploymentsProviderRef)`), NOT from `ctx.data`. It is
 * read-first (the list/current pointer); the detail view drills into one deployment's logs/inspect via
 * `DeployTargetOps.logs()/.inspect()`.
 *
 * Today the dashboard has NO Deployments page — `serve.ts`'s `view(route)` is a hardcoded if/else and `@ever-zero/plugin-ui` contributes only `ever.command`. Spec 048
 * introduced `DashboardPage` + the `UiSurfacePoint` extension point so a deploy plugin can contribute
 * pages; THIS contract is the first concrete consumer of that seam (the deploy-* plugin contributes a
 * Deployments page; the hosted platform wraps it per project).
 *
 * Two seams:
 *   1. `DeploymentsPage` / `DeploymentDetailPage` — the page descriptors (satisfy 048 `DashboardPage`)
 *      registered via a `UiSurfaceContribution`. Routes `/deployments` + `/deployments/<id>`.
 *   2. The projector functions `projectDeploymentsList` / `projectDeploymentDetail` — pure
 *      data→IR projections (Principle 1) over existing catalog node kinds (048-added + pre-existing).
 *
 * Grounding: spec 048 (the UI surface spine: `DashboardPage`, `UiSurfacePoint`, the `PageContext`
 * provider-resolution seam `ctx.resolve` / `PageDataResolver` (FR-032), nav composition (FR-033/FR-024),
 * and the five 048-added kinds `nav`/`table`/`key-value`/`log-stream`/`metric`; the `badge`/
 * `status-badge` kinds this page reuses PRE-DATE 048 in `catalog.ts`), design §67/§71.5 (the dashboard
 * rendered as an Ever Zero app over the same tiers/cache), §15.2 (provenance logs), §70.1 (inspect), §62
 * (promote/rollback). Constitution Principles 1 (data-not-code), 4 (cache-first), 6 (no iframes),
 * 7 (bi-modal), 8 (swappable), 9 (runtime, capability-scoped), 11 (stable URLs). Spec 049
 * FR-014..FR-017, FR-021, FR-024, NFR-001..NFR-005, NFR-007.
 *
 * Self-contained + vendorable: imports nothing from docs/specs and nothing from a vendor. The 048
 * shapes (`RenderedView`, `DashboardPage`, `PageContext`, node kinds) and the `Deployment` shapes
 * (./deployment.ts) are RE-STATED here as opaque/minimal mirrors so this file stands alone; the
 * package substitutes the real types (048's catalog.ts + this feature's `Deployment` model are the
 * sources of truth — "vendored, not imported").
 */

// ─────────────────────────────────────────────────────────────────────────────
// Re-stated shapes from spec 048 (the UI surface spine) — minimal, self-contained mirrors.
// ─────────────────────────────────────────────────────────────────────────────

/** Primitives only — deterministic, JSON-safe (mirror of 048 `NodeValue`). */
export type NodeValue = string | number | boolean | null;

/** Cache tier (mirror of 048 `RenderTier`). `'cached'` for deterministic YAML/store derivations. */
export type RenderTier = 'cached' | 'live';

/**
 * The shared IR node kinds this page uses, re-stated from spec 048's contract (`ui-surface.ts`) and
 * the PRE-EXISTING catalog (`catalog.ts`). Spec 048 added exactly five kinds —
 * `nav`/`table`/`key-value`/`log-stream`/`metric` — as the shared 049–053 vocabulary; `badge` and
 * `status-badge` are NOT among them, they are PRE-EXISTING catalog kinds (catalog.ts:60 / :105) this
 * page reuses. Spec 049 adds NO new kind — it composes the 048-added `table` (the deployments list),
 * `metric` (per-env summary tiles), and `log-stream` (the detail logs mount), plus the PRE-EXISTING
 * `badge` (the tone-coded lifecycle/url state), `status-badge` (the catalog's closed-lifecycle pin),
 * `heading`/`section`/`grid`/`button-link`/`alert`/`detail-list` kinds.
 */
export interface TableNode {
  readonly kind: 'table';
  readonly columns: ReadonlyArray<{ readonly key: string; readonly label: string }>;
  readonly rows: ReadonlyArray<Record<string, NodeValue>>;
  readonly rowHref?: ReadonlyArray<string | null>;
  readonly emptyText?: string;
}
/**
 * The PRE-EXISTING tone-coded badge kind (catalog.ts:60 `BadgeNode`) — a `{ tone; text }` shape.
 * This is what spec 049 uses for the lifecycle (`ready`/`building`/`error`/…) and url-knowledge
 * (`provisioned`/`pending`) badges, since those need a free-text tone-coded label. Re-stated here as
 * an opaque mirror; the package substitutes the real catalog `BadgeNode`. The tone enum matches the
 * catalog VERBATIM (`'ok' | 'warn' | 'error' | 'neutral'`) — spec 049 does NOT widen it.
 */
export interface BadgeNode {
  readonly kind: 'badge';
  readonly tone: 'ok' | 'warn' | 'error' | 'neutral';
  readonly text: string;
}
/**
 * The PRE-EXISTING `status-badge` catalog kind (catalog.ts:105 `StatusBadgeNode`) — a `{ status;
 * label }` shape over a CLOSED lifecycle enum (`'active' | 'provisioning' | 'dangling' | 'archived'`).
 * Re-stated here VERBATIM as the catalog defines it (spec 049 does NOT redefine or widen it). Spec 049
 * does NOT use this kind for its tone-coded badges (those use `badge` above, which carries a free
 * tone+text); it is re-stated only so the union below mirrors the real catalog and the projectors are
 * type-checked against the real `status-badge` shape rather than a third incompatible one.
 */
export interface StatusBadgeNode {
  readonly kind: 'status-badge';
  readonly status: 'active' | 'provisioning' | 'dangling' | 'archived';
  readonly label: string;
}
export interface MetricNode {
  readonly kind: 'metric';
  readonly label: string;
  readonly value: NodeValue;
  readonly delta?: { readonly value: NodeValue; readonly direction: 'up' | 'down' | 'flat' };
}
export interface LogStreamNode {
  readonly kind: 'log-stream';
  readonly streamId: string;
  /** Token-gated loopback socket URL (built via `PageContext.socketUrl`). NEVER an iframe (Principle 6). */
  readonly socketUrl: string;
  readonly seed?: readonly string[];
}
/** Opaque stand-in for the rest of the catalog (heading/section/grid/button-link/alert/detail-list/nav). */
export type ExistingDashboardNode = { readonly kind: string };

/** The IR node union this page emits — the existing catalog widened by 048 (additive, no iframe). */
export type DashboardNode =
  | ExistingDashboardNode
  | TableNode
  | BadgeNode
  | StatusBadgeNode
  | MetricNode
  | LogStreamNode;

/** A projected view (mirror of 048 `RenderedView`). MUST contain only `DashboardNode`s. */
export interface RenderedView {
  readonly route: string;
  readonly title: string;
  readonly tier: RenderTier;
  readonly nodes: DashboardNode[];
}

/** A route matcher (mirror of 048 `PageRoute`). */
export type PageRoute = string | { readonly pattern: RegExp };

/**
 * Opaque stand-in for the phantom-typed `*ProviderRef` token from `@ever-zero/plugin` (mirror of 048
 * `ProviderRef<T>`). `DeploymentsProviderRef` (./deployments-provider.ts) is one such ref. Declared,
 * not defined — the kernel/package supply the concrete token; `ctx.resolve` reads the boot binding.
 */
export type ProviderRef<T> = { readonly __provided?: () => T };

/**
 * The page-render context (mirror of 048 `PageContext`). `data` is opaque (the whole-workspace model);
 * a CONTRIBUTED feature page reaches ITS OWN data — which is NOT in `ctx.data` — through the 048
 * provider-resolution seam `ctx.resolve(ref)` (048 FR-032), populated by the registry's
 * `PageDataResolver` step immediately BEFORE `project(ctx)`. The Deployments page resolves
 * `DeploymentsProviderRef` into a `DeploymentsReadModel`; it MUST NOT assume `ctx.data` already
 * contains deployment history.
 */
export interface PageContext {
  readonly route: string;
  readonly param?: string;
  /**
   * The read-only WHOLE-WORKSPACE data the page renders FROM — never mutated, never code (Principle 1).
   * It holds NONE of this feature's deployment history; the page reaches that via `resolve` below.
   */
  readonly data: unknown;
  /** Build a token-gated loopback `ws(s)://` URL for a live mount (the detail log stream). */
  socketUrl(name: string): string;
  /**
   * Resolve the kernel-bound provider for a `*ProviderRef` (the 048 `PageContext` provider-resolution
   * seam, 048 FR-032), resolved ONCE at boot under the contributing plugin's grant. The Deployments
   * page calls `ctx.resolve(DeploymentsProviderRef)` to obtain ITS provider's data — NOT from
   * `ctx.data`. Returns `undefined` for an unbound/ungranted ref (the 048 shipped default) so the page
   * degrades to its HONEST EMPTY STATE (`table.emptyText`), never a hard "not provisioned" error.
   */
  resolve<T>(ref: ProviderRef<T>): T | undefined;
}

/** A dashboard page descriptor (mirror of 048 `DashboardPage`). */
export interface DashboardPage {
  readonly id: string;
  readonly route: PageRoute;
  readonly title: string;
  readonly nav?: { readonly group: string; readonly label: string; readonly order?: number };
  readonly tier: RenderTier;
  project(ctx: PageContext): RenderedView | Promise<RenderedView>;
}

/** A plugin's page contribution (mirror of 048 `UiSurfaceContribution`). */
export interface UiSurfaceContribution {
  readonly plugin: string;
  readonly pages: DashboardPage[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Re-stated `Deployment` shapes (mirror ./deployment.ts) the projectors read.
// ─────────────────────────────────────────────────────────────────────────────

export type Environment = 'production' | 'preview' | 'development';
export type DeploymentStatus = 'queued' | 'building' | 'ready' | 'error' | 'canceled' | 'unknown';

/** Opaque-but-typed stand-in for `Deployment` (./deployment.ts) — the fields the projectors read. */
export interface Deployment {
  readonly id: string;
  readonly env: Environment;
  readonly target: string;
  readonly status: DeploymentStatus;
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

export interface CurrentDeploymentPointer {
  readonly env: Environment;
  readonly current: Deployment | null;
  readonly latest: Deployment | null;
  readonly rolledBack: boolean;
}

/** The read-model the page is projected FROM — what `PageContext.data` resolves to for this page. */
export interface DeploymentsReadModel {
  /** The project this page is scoped to (single-project install: the one project). */
  readonly project: string;
  /** Deployments newest-first (from `DeploymentsProvider.list`). MAY be empty (first-run). */
  readonly deployments: readonly Deployment[];
  /** Per-environment current pointers (production/preview/development). */
  readonly current: readonly CurrentDeploymentPointer[];
}

/** The read-model for the detail view — one deployment + its inspect/log seed. */
export interface DeploymentDetailReadModel {
  readonly deployment: Deployment;
  /** Tier mix + routes + resolved providers (from `DeployTargetOps.inspect`). */
  readonly inspect?: {
    readonly routes: readonly string[];
    readonly tierMix: Readonly<Record<string, number>>;
    readonly resolvedProviders: Readonly<Record<string, string>>;
  };
  /** Initial log lines to seed the live `log-stream` mount (from a one-shot `logs()` drain). */
  readonly logSeed?: readonly string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. The page descriptors.
// ─────────────────────────────────────────────────────────────────────────────

/** Canonical route ids/patterns (stable, crawlable URLs — Principle 11). */
export const DEPLOYMENTS_ROUTE = '/deployments' as const;
/** `/deployments/<id>` — the first capture group is the deployment id (percent-decoded by 048). */
export const DEPLOYMENT_DETAIL_ROUTE_PATTERN = /^\/deployments\/([^/]+)$/;

/**
 * The Deployments list page. `tier: 'cached'` — it is a deterministic derivation of the store
 * (Principle 4); the live build progress, if any, refreshes on navigation, not via a socket on this
 * page (the detail page owns the live log mount). Registered with `nav` metadata (`group: 'Project'`,
 * `label: 'Deployments'`) so it appears in the dashboard chrome automatically (048 FR-010/FR-033
 * nav-from-metadata) and `0 ui` ROUTES to it + `GET /_ever/api/v1/pages` lists it (048 FR-024). MUST
 * emit no iframe (Principle 6).
 *
 * `project(ctx)` resolves the deployments provider via the 048 seam —
 * `ctx.resolve(DeploymentsProviderRef)` — into a `DeploymentsReadModel`, then delegates to
 * `projectDeploymentsList`. When the provider is unbound/ungranted (`ctx.resolve` returns
 * `undefined` — the 048 shipped default), the page renders the table's `emptyText` HONEST EMPTY STATE
 * (FR-007/FR-016), never a hard "not provisioned" error. With a creds-free default provider bound
 * over the LOCAL `DeployStore` (`ever.output/deployments.json`), a local project with recorded
 * deploys SEES its history (FR-024-via-048, NFR-005).
 */
export interface DeploymentsPage extends DashboardPage {
  readonly id: 'deployments';
  readonly route: typeof DEPLOYMENTS_ROUTE;
  readonly tier: 'cached';
  readonly nav: { readonly group: 'Project'; readonly label: 'Deployments'; readonly order?: number };
}

/**
 * The deployment detail page. `tier: 'live'` — it mounts a `log-stream` of the deployment's
 * provenance-rich traces (§15.2) via the token-gated socket. Drills into one deployment's
 * inspect/logs (`DeployTargetOps.inspect/.logs`). `project(ctx)` resolves the same provider via
 * `ctx.resolve(DeploymentsProviderRef)` (the 048 seam) + `ctx.param` (the deployment id) into a
 * `DeploymentDetailReadModel`; an unresolved provider or unknown id degrades to an honest
 * not-found/empty affordance (NFR-006), never a crash.
 */
export interface DeploymentDetailPage extends DashboardPage {
  readonly id: 'deployment-detail';
  readonly route: { readonly pattern: RegExp };
  readonly tier: 'live';
}

/**
 * The `UiSurfaceContribution` the deploy-* plugin registers (`reg.get(UiSurfacePoint).add(...)`),
 * contributing BOTH pages under the contributing plugin's least-privilege grant (Principle 9). This
 * is the wiring that the design for deployments: the page is contributed,
 * not hardcoded into `serve.ts`.
 */
export interface DeploymentsSurfaceContribution extends UiSurfaceContribution {
  readonly plugin: string; // e.g. '@ever-zero/deploy-node' (or the @ever-zero/plugin-ui built-in)
  readonly pages: [DeploymentsPage, DeploymentDetailPage];
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. The projector functions (pure data → IR; Principle 1).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Project the deployments read-model into the list view: per-env `metric` summary tiles + a `badge`
 * (the PRE-EXISTING tone-coded catalog kind) for the current production state + a `table` of
 * deployments (newest-first), each row linking to `/deployments/<id>`. An empty history MUST render
 * the table's `emptyText` (a usable first-run state), NEVER a blank/broken view (FR-004, FR-016).
 *
 * Tier mapping (FR-021): the table renders BOTH axes distinctly — the lifecycle
 * `status` (`queued|building|ready|error|canceled`) AND the url-knowledge `provisioning` state — as
 * separate cells/badges; it MUST NOT collapse "building" and "url pending" into one signal.
 *
 * MUST be a pure function of `model` (same input ⇒ same view) so the page is cacheable (Principle 4),
 * and MUST produce no iframe node (Principle 6).
 */
export interface ProjectDeploymentsList {
  (model: DeploymentsReadModel): RenderedView;
}

/**
 * Project one deployment's detail view: a `detail-list` of its fields (id, env, target, commit,
 * created/ready timestamps, source, aliases) + a `badge` (the tone-coded lifecycle/url state) + a
 * `log-stream` mounting the provenance traces (§15.2) over the token-gated socket. The render
 * commit/url are shown HONESTLY — an unknown url renders as "pending (<reason>)", never a fabricated
 * link (NFR-006).
 */
export interface ProjectDeploymentDetail {
  (model: DeploymentDetailReadModel, ctx: { socketUrl(name: string): string }): RenderedView;
}

/**
 * Map a `Deployment` to its display badge(s) — the SINGLE place the tone mapping lives so the list
 * and detail views agree. Both badges are the PRE-EXISTING tone-coded catalog `badge` kind (catalog.ts
 * `BadgeNode { tone; text }`), NOT the closed-enum `status-badge` kind. Lifecycle → tone: ready=ok,
 * building/queued=neutral, error=error, canceled=neutral, unknown=neutral. URL → tone: provisioned=ok,
 * pending=warn. Two badges, two axes. (The catalog `badge` tone enum is `'ok'|'warn'|'error'|
 * 'neutral'`; spec 049 does NOT widen it, so `queued`/`building` map to `neutral`, not an invented
 * `info` tone.)
 */
export interface DeploymentBadges {
  lifecycle(d: Deployment): BadgeNode;
  url(d: Deployment): BadgeNode;
}

// INVARIANTS (covered by contract tests):
// I1. SHARED-KINDS-ONLY — the page emits only IR kinds that already EXIST in the catalog: the
//     048-added `table`/`metric`/`log-stream` PLUS the PRE-EXISTING `badge`/`status-badge` and the
//     other existing kinds (heading/section/grid/button-link/alert/detail-list); it adds NO new node
//     kind and does NOT redefine or widen `badge`/`status-badge` (FR-014, "no feature reinvents a
//     kind"; 048 added only nav/table/key-value/log-stream/metric — badge/status-badge are catalog.ts).
// I2. NO-IFRAME — every `RenderedView` this contract produces passes `assertNoIframe`; the detail
//     `log-stream` is a DOM/WebSocket mount, never a frame (Principle 6, FR-017).
// I3. PURE-FROM-DATA — `projectDeploymentsList`/`projectDeploymentDetail` are pure functions of their
//     read-model; they perform no store write and read no UI code from the data repo (Principle 1,
//     FR-015, NFR-001).
// I4. EMPTY-STATE — a zero-deployment model (or an unresolved provider) renders the table `emptyText` +
//     a "no deployments yet" affordance, never a blank/broken page (FR-004, FR-016).
// I5. TWO-AXES-DISTINCT — the list/detail render the lifecycle `status` and the url `provisioning`
//     state as SEPARATE `badge`s/cells; they are never conflated (FR-021).
// I6. HONEST-URL — a deployment with `provisioning.status !== 'provisioned'` renders a "pending"
//     label, never a fabricated url link (NFR-006, Principle 11).
// I7. CONTRIBUTED-NOT-HARDCODED — the pages register via a `UiSurfaceContribution` through the 048
//     `UiSurfacePoint`, AFTER the built-ins, with `nav` metadata; `serve.ts`'s router is NOT edited for
//     this feature, so `0 ui` ROUTES the page + `GET /_ever/api/v1/pages` lists it (FR-014, FR-024-via-
//     048; the 048 page registry is the seam).
// I8. CACHED-LIST / LIVE-DETAIL — the list page is `tier: 'cached'` (deterministic derivation), the
//     detail page is `tier: 'live'` (it mounts a log stream); `view.tier === page.tier` (Principle 4,
//     FR-008-via-048).
// I9. STABLE-ROUTES — `/deployments` + `/deployments/<id>` are stable, crawlable, addressable routes;
//     the id is percent-encoded in links (Principle 11, FR-017).
// I10. RESOLVES-OWN-PROVIDER — the page reaches its deployment history via the 048 PageContext seam
//      `ctx.resolve(DeploymentsProviderRef)` (NOT `ctx.data`); an unbound/ungranted provider returns
//      `undefined` so the page renders its honest empty state, never a hard error (FR-014, NFR-005;
//      048 FR-032/`PageDataResolver`). The creds-free DEFAULT provider over the local `DeployStore`
//      (`ever.output/deployments.json`) makes a zero-credential local project SHOW its real history.
