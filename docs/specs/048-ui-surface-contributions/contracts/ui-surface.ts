/**
 * Contract: ui-surface
 * Feature: 048-ui-surface-contributions (@ever-zero/plugin-ui surface contributions)
 *
 * The extensibility SPINE the dashboard's feature pages (049–053) build on. Today
 * `@ever-zero/plugin-ui` has NO page registry (`serve.ts`'s `view(route)` is a hardcoded if/else
 * switch), NO navigation IR node, and NO way for OTHER plugins to
 * contribute pages. This contract introduces all three, ADDITIVELY: the built-in projector
 * functions (`renderProjectList` / `renderSettings` / `renderProjectView` — render-dashboard.ts)
 * keep working unchanged by registering themselves as built-in `DashboardPage`s, and the existing
 * closed `DashboardNode` union is WIDENED with new optional content kinds (never narrowed).
 *
 * Three seams are defined here:
 *   1. `DashboardPage` + `DashboardPageRegistry` — replace the hardcoded `view(route)` if/else with
 *      an ordered registry lookup. `serve.ts` iterates the
 *      registry instead of matching literal route strings.
 *   2. `UiSurfacePoint` — a kernel ACCUMULATING extension point (`definePoint<UiSurfaceContribution>
 *      ('ever.ui-surface')`, mirroring `CommandPoint` / `ProtocolPoint` in @ever-zero/plugin's points.ts)
 *      so ANY plugin (deploy-*, secrets-*, domains, plugin-admin) can contribute a `DashboardPage`.
 *   3. New ADDITIVE `DashboardNode` content kinds the feature pages share (`nav`, `table`,
 *      `key-value`, `log-stream`, `metric`) — the common vocabulary 049–053 reuse, so no feature
 *      reinvents a kind. NOTE: adding a kind is a FOUR-PLACE
 *      registration; all four places are enumerated below (see // FOUR-PLACE REGISTRATION).
 *
 * Grounding: design §67/§71.5 (the dashboard rendered as an Ever Zero app over the same tiers/cache),
 * §72.8 (optional, runtime-installable plugin), Constitution Principle 8 (everything swappable
 * behind a typed interface), Principle 9 (plugins install at runtime, capability-scoped),
 * Principle 1/6 (data-not-code; no iframes). Realizes spec 048 FR-001..FR-019 + FR-032 (PageContext
 * provider resolution) + FR-033 (nav composition), NFR-001..NFR-008.
 *
 * Self-contained + vendorable: this file imports nothing from docs/specs and nothing from a vendor.
 * It is the verbatim reference the package's `src/render/kit/catalog.ts` and the kernel point wiring
 * are kept in sync with (the "vendored, not imported" discipline — CLAUDE.md Known Gotchas).
 */

// ─────────────────────────────────────────────────────────────────────────────
// Render-tier + view shapes (re-stated here so the contract is self-contained).
// These mirror `src/render/render-dashboard.ts` (`RenderTier`, `RenderedView`) exactly; the page
// `project(ctx)` function returns one of these. They are NOT redefined in the package — the package
// is the source of truth and this contract is the vendored mirror (additive only).
// ─────────────────────────────────────────────────────────────────────────────

/** A node attribute value — primitives only (deterministic, serialisable; no functions/markup). */
export type NodeValue = string | number | boolean | null;

/**
 * Determinism/cache tier for a rendered view (Constitution Principle 4). MUST be `'cached'` for a
 * pure, deterministic derivation of repo YAML; `'live'` is the earned exception (a streamed console,
 * a log-stream mount). A contributed page MUST tag a tier so the runtime caches it correctly.
 */
export type RenderTier = 'cached' | 'live';

/**
 * A projected view: a stable route, a title, the cache tier, and the IR nodes. This is the JSON-safe
 * wire shape both the local browser and the platform consume (the same shape `serve.ts`'s internal
 * `view(route)` already produces). MUST contain only `DashboardNode`s (primitives-only IR).
 */
export interface RenderedView {
  readonly route: string;
  readonly title: string;
  readonly tier: RenderTier;
  readonly nodes: DashboardNode[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. DashboardPage — the page descriptor + the ordered registry.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A route matcher. A plain `string` matches a path exactly (`'/settings'`); a `{ pattern }` form
 * carries a `RegExp` whose first capture group (if any) is the path parameter (mirrors the existing
 * `PROJECT_ROUTE_RE = /^\/projects\/([^/]+)$/` in serve.ts:138). A page MUST declare exactly one.
 */
export type PageRoute = string | { readonly pattern: RegExp };

/**
 * The context handed to a page's `project()` function when a request resolves to it. It carries the
 * read-only workspace/project data the page renders FROM (never code — Principle 1) plus the matched
 * route + any captured parameter, and a token-gated socket-URL builder for pages that mount a live
 * console/log stream. The shape is intentionally minimal and additive: hosts/plugins read what they
 * need; new optional fields MAY be added later without breaking existing pages.
 *
 * [NEEDS CLARIFICATION — FR-013]: the exact read-model surface a contributed page may read (full
 * `Workspace` vs a scoped projection) is shipped MVP-wide (the whole resolved workspace) behind this
 * `ctx.data` seam; a narrower per-page capability projection is routed to Governance.
 *
 * PROVIDER RESOLUTION (FR-032): `ctx.data` carries the whole resolved workspace, which holds NONE of a
 * feature's data (deployments/logs/secrets/domains/plugins). A CONTRIBUTED page therefore reaches its
 * own feature data through the typed `ctx.resolve(ref)` accessor — the kernel-resolved provider bound
 * for a `*ProviderRef`, populated by the registry's `PageDataResolver` step run immediately BEFORE
 * `project(ctx)`, under the contributing plugin's grant. 049–053 reference `ctx.resolve` /
 * `PageDataResolver` VERBATIM. Built-in pages keep reading `ctx.data` unchanged (`ctx.data` is never
 * narrowed); a page with no provider dependency ignores `ctx.resolve`.
 */
export interface PageContext {
  /**
   * The matched route as requested (e.g. `'/projects/acme-careers'`). Always present.
   */
  readonly route: string;
  /**
   * The first capture group of a `{ pattern }` route, percent-decoded, or `undefined` for an exact
   * `string` route. (e.g. the project name for `/projects/<name>`.)
   */
  readonly param?: string;
  /**
   * The read-only data the page renders from — the resolved workspace model + any per-request
   * grounding. Opaque here (owned by the package's `Workspace` model in `src/workspace/model.ts`);
   * a contributed page receives it typed by the package, never a vendor object. MUST NOT be mutated.
   */
  readonly data: unknown;
  /**
   * Build a token-gated loopback WebSocket URL for a named live mount (console / log-stream),
   * mirroring `serve.ts`'s `consoleSocketUrl`. MUST return only a loopback `ws://`/`wss://` URL
   * (NFR-004). A page that renders no live mount MAY ignore it.
   */
  socketUrl(name: string): string;
  /**
   * Resolve the kernel-bound provider for a `*ProviderRef` (FR-032). Returns the provider resolved
   * ONCE at boot (the request path never re-resolves — Plugin System invariant), bound from the
   * CONTRIBUTING plugin's `provides[<Ref>]` under its least-privilege grant. A contributed feature
   * page renders from ITS provider's data via `ctx.resolve` — NOT from the whole-workspace `ctx.data`.
   * Returns `undefined` for an unbound/ungranted ref (shipped default) so the page degrades to its
   * honest empty state (e.g. `TableNode.emptyText`), never a hard "not provisioned" error. Built-in
   * pages do not call this. The registry's {@link PageDataResolver} populates it before `project(ctx)`.
   */
  resolve<T>(ref: ProviderRef<T>): T | undefined;
}

/**
 * Opaque stand-in for the existing phantom-typed provider token from `@ever-zero/plugin` (refs end in
 * `Ref`). Declared (not defined) so this contract neither re-spells nor forks the kernel's token; the
 * package/kernel supply the concrete `ProviderRef`. `ctx.resolve` reads the binding the kernel already
 * resolved at boot — no new resolution machinery (FR-032).
 */
export type ProviderRef<T> = { readonly __provided?: () => T };

/**
 * The per-page DATA-RESOLUTION step the registry runs immediately BEFORE `page.project(ctx)` (FR-032).
 * It binds `ctx.resolve(ref)` to the kernel's boot-resolved provider for the page's contributing
 * plugin, under that plugin's grant, so a contributed page reaches its OWN feature data without
 * widening `ctx.data`. The named seam 049–053 reference VERBATIM. An unbound/ungranted ref resolves to
 * `undefined` (shipped default → the page's empty state); a throwing resolver is isolated into the same
 * visible-degradation path. Built-in pages are unaffected (`ctx.data` is never narrowed).
 */
export interface PageDataResolver {
  /** Build the `resolve` accessor for a page's render, under the contributing plugin's grant. */
  resolverFor(page: DashboardPage): <T>(ref: ProviderRef<T>) => T | undefined;
}

/**
 * A dashboard page descriptor. A "page" is a route + a projector function returning a `RenderedView`
 * (makes this implicit shape explicit). Built-in pages register
 * themselves with these descriptors; contributed pages arrive via {@link UiSurfaceContribution}.
 *
 * INVARIANT: a page produces its view PURELY from `ctx.data` + the package's kit (Principle 1) and
 * its `RenderedView` MUST contain no `iframe`-kind node (Principle 6 — enforced by `assertNoIframe`).
 */
export interface DashboardPage {
  /** Stable, unique page id (e.g. `'projects'`, `'deployments'`). MUST be unique in the registry. */
  readonly id: string;
  /** The route this page answers (exact string or a `{ pattern }` RegExp). */
  readonly route: PageRoute;
  /** Human/agent-facing title for the view + nav label fallback. */
  readonly title: string;
  /**
   * Optional navigation placement. When present, the page is surfaced in the dashboard chrome (a
   * `nav` node — see {@link NavNode}). `order` sorts within a `group` ascending (default: append).
   */
  readonly nav?: {
    readonly group: string;
    readonly label: string;
    readonly order?: number;
  };
  /**
   * The cache tier the page renders at. A cached page MUST be a deterministic derivation of repo
   * data; `'live'` is reserved for pages that mount a live stream (Principle 4).
   */
  readonly tier: RenderTier;
  /**
   * Project the page's `RenderedView` from `ctx`. MAY be async (a page that probes a data repo).
   * MUST NOT perform a mutation as a side effect of rendering (renders are GET-shaped — read-only).
   * MUST return a view whose `route` echoes `ctx.route` and whose `tier` equals `this.tier`.
   */
  project(ctx: PageContext): RenderedView | Promise<RenderedView>;
}

/**
 * The ordered page registry `serve.ts` iterates instead of the hardcoded `view(route)` if/else. Lookup is FIRST-MATCH in registration order; built-ins
 * register first so a contributed page cannot silently shadow `/`, `/settings`, or `/projects/<name>`
 * (route-collision policy — see I3 + the FR-006 clarification).
 */
export interface DashboardPageRegistry {
  /**
   * Register a page. MUST reject a duplicate `id` (typed error) and MUST reject a page whose exact
   * `string` route collides with an already-registered exact route (route-collision, FR-006). A
   * `{ pattern }` route that overlaps an earlier pattern is allowed (first-match wins) but SHOULD be
   * reported as a diagnostic.
   */
  add(page: DashboardPage): void;
  /**
   * Resolve a request path to the first matching page + its decoded `param`, or `null` when no page
   * matches. `serve.ts` calls this in `view(route)`; a `null` result is the unknown-route case
   * (see FR-007 / the api 404-vs-fallthrough clarification in ./ui-json-api.ts).
   */
  match(path: string): { readonly page: DashboardPage; readonly param?: string } | null;
  /** The registered pages in order — the source for `GET …/pages` nav metadata (ui-json-api.ts). */
  pages(): readonly DashboardPage[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. UiSurfacePoint — the kernel extension point other plugins contribute through.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A plugin's contribution of dashboard pages. A plugin's `register(reg)` does
 * `reg.get(UiSurfacePoint).add({ plugin: '@ever-zero/deploy-node', pages: [deploymentsPage] })`. ALL
 * contributions accumulate (extension-point semantics, §32) — every contributed page stays active —
 * and are merged into the {@link DashboardPageRegistry} after the built-ins, under the contributing
 * plugin's least-privilege grant (Principle 9).
 */
export interface UiSurfaceContribution {
  /** The contributing plugin's name (e.g. `'@ever-zero/deploy-node'`), for diagnostics + nav grouping. */
  readonly plugin: string;
  /** The pages the plugin contributes. Each MUST satisfy {@link DashboardPage}. */
  readonly pages: DashboardPage[];
}

/**
 * The kernel ACCUMULATING extension point for dashboard surface contributions. Defined exactly like
 * the other points in @ever-zero/plugin's `points.ts`:
 *
 *   export const UiSurfacePoint = definePoint<UiSurfaceContribution>('ever.ui-surface');
 *
 * This contract declares the id + item type so the package + kernel line up; the concrete
 * `definePoint` machinery lives in @ever-zero/plugin (feature 001). The dashboard collects every
 * contribution at boot and folds it into the registry. MUST be additive: a kernel without this point
 * (the plugin absent) is unaffected, and `@ever-zero/plugin-ui` with no contributors behaves exactly as
 * today (built-ins only).
 *
 * Extension points end in `Point` (CLAUDE.md naming). The id string is the kernel's accumulation key.
 */
export interface UiSurfacePoint {
  /** Stable id — MUST be `'ever.ui-surface'`. */
  readonly id: 'ever.ui-surface';
  /** Phantom — never present at runtime; carries the contributed type for compile-time inference. */
  readonly __item?: () => UiSurfaceContribution;
}

/** The canonical id of the surface extension point. */
export const UI_SURFACE_POINT_ID = 'ever.ui-surface' as const;

// ─────────────────────────────────────────────────────────────────────────────
// 3. New ADDITIVE DashboardNode content kinds (the shared 049–053 vocabulary).
//
// FOUR-PLACE REGISTRATION — adding a kind MUST touch all four,
// in this order, and only the first two are compiler-enforced:
//   (1) the `DashboardNode` union + `NODE_KINDS` literal + `CATALOG.version` bump  (catalog.ts)
//   (2) the inert-HTML `renderNode` switch `case` (the `default: never` check fails to compile
//       until added)                                                              (project-html.ts)
//   (3) the Solid `solidComponents` map entry                            (render-solid/components.tsx)
//   (4) the React `reactComponents` map entry                            (render-react/components.tsx)
// Each kind below carries an `// FOUR-PLACE` reminder. Container kinds (children recurse) MUST also be
// added to `childNodesOf` (catalog.ts) so `walkNodes`/`assertNoIframe` stay correct.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A navigation chrome surface — the first-class multi-page affordance the dashboard lacks today. Wires to the existing-but-UNUSED `sidebarMenuButtonVariants`
 * (theme/variants.ts:82). Built from {@link DashboardPage.nav} metadata across the registry, so
 * contributed pages appear in the chrome automatically. NEVER an iframe; pure inert links.
 *
 * COMPOSED, NOT JUST DERIVED (FR-033): deriving this node is not enough — `serve.ts` PREPENDS it as
 * the FIRST node of every served `RenderedView.nodes` (an additive chrome region in a well-known slot
 * at index 0), without altering the page BODY nodes the projector returned. That is what makes a user
 * running `0 ui` actually ROUTE to and SEE a contributed page in the nav, and `GET …/pages` lists it.
 * FR-002's byte-equivalence is scoped to the page BODY (snapshotted separately from the prepended nav);
 * with a built-in-only registry the composed nav lists exactly the built-in pages, marking the active
 * route — backward-compatible. FOUR-PLACE.
 */
export interface NavNode {
  readonly kind: 'nav';
  /** Items grouped + ordered by the contributing pages' `nav` metadata. */
  readonly items: ReadonlyArray<{
    /** A stable, crawlable internal route (Principle 11). */
    readonly href: string;
    readonly label: string;
    /** Whether this item is the active page (the current route). */
    readonly active: boolean;
    /** Optional `nav.group` for sectioned chrome. */
    readonly group?: string;
  }>;
}

/**
 * A data table — columns + rows of {@link NodeValue} (deployments list, plugin list, domain list).
 * The shared tabular kind so 049–053 do not each invent one. Cells are primitives only (deterministic,
 * JSON-safe). Optional per-cell `href` lets a cell link without a separate node kind. FOUR-PLACE.
 */
export interface TableNode {
  readonly kind: 'table';
  readonly columns: ReadonlyArray<{ readonly key: string; readonly label: string }>;
  readonly rows: ReadonlyArray<Record<string, NodeValue>>;
  /** Optional per-row internal route for a clickable row (a stable URL, never a JS handler). */
  readonly rowHref?: ReadonlyArray<string | null>;
  /** Empty-state text when `rows` is empty (a usable first-run state, not a blank table). */
  readonly emptyText?: string;
}

/**
 * A key/value list with per-row MASKING — the shared shape for env vars / secrets (053) and config
 * surfaces. A `masked` row MUST be rendered with its value hidden by construction (the value field
 * carries a redacted placeholder, NOT the secret — secrets are referenced by name, Principle 9 /
 * NFR-005; the IR never carries a secret value). FOUR-PLACE.
 */
export interface KeyValueNode {
  readonly kind: 'key-value';
  readonly rows: ReadonlyArray<{
    readonly key: string;
    /** The displayed value. For a masked row this MUST already be a redacted placeholder. */
    readonly value: NodeValue;
    /** When true the row is a secret-by-name reference; the renderer MUST present it masked. */
    readonly masked?: boolean;
  }>;
}

/**
 * A live console/log mount slot — a DOM terminal/stream target, the generalisation of the existing
 * `console-mount` kind (it MUST NOT be an iframe — Principle 6, same as `console-mount`). The shared
 * mount for a deploy-logs view (049) / build-logs (052). `tier` of the hosting page MUST be `'live'`.
 * The client wires this slot to a token-gated WebSocket exactly as `console-mount` is wired today.
 * FOUR-PLACE.
 */
export interface LogStreamNode {
  readonly kind: 'log-stream';
  /** A stable id for the stream (e.g. a deployment id) the client uses to label the mount. */
  readonly streamId: string;
  /** The token-gated loopback socket URL (built via {@link PageContext.socketUrl}). */
  readonly socketUrl: string;
  /** Optional initial/last-known lines to render before the live stream attaches. */
  readonly seed?: readonly string[];
}

/**
 * A single metric tile — label + value + optional delta (a deployments/usage summary stat). The
 * shared KPI kind so a metrics row composes from `grid` + `metric` rather than ad-hoc fields.
 * Primitives only. FOUR-PLACE.
 */
export interface MetricNode {
  readonly kind: 'metric';
  readonly label: string;
  readonly value: NodeValue;
  /** Optional signed change vs a prior period; `direction` drives tone (up/down/flat). */
  readonly delta?: {
    readonly value: NodeValue;
    readonly direction: 'up' | 'down' | 'flat';
  };
}

/**
 * The dashboard IR node union — the EXISTING closed union (catalog.ts) WIDENED with the five new
 * kinds above (additive; the existing 16 kinds are unchanged and listed by reference). By
 * construction there is NO `iframe` kind (Principle 6). Authoring code MUST treat this as closed +
 * additive: new kinds are appended, never removed, and every consumer routes an unknown kind to a
 * `fallback` (renderer-contract.ts), never throws.
 *
 * (The 16 existing kinds — heading, text, link, field, list, card, badge, console-mount, action,
 * section, grid, detail-list, status-badge, alert, button-link, console-v2-panel — are owned by
 * catalog.ts and re-exported there; only the additions are spelled out in this contract.)
 */
export type DashboardSurfaceNode =
  | NavNode
  | TableNode
  | KeyValueNode
  | LogStreamNode
  | MetricNode;

/**
 * The full node union as the catalog will expose it after this feature: the existing nodes
 * (referenced opaquely as `ExistingDashboardNode` to keep this contract self-contained) plus the
 * additive {@link DashboardSurfaceNode}s. The package's `catalog.ts` is the authoritative definition;
 * this alias documents the union widening for downstream specs.
 */
export type DashboardNode = ExistingDashboardNode | DashboardSurfaceNode;

/**
 * Opaque stand-in for the 16 kinds already defined in `src/render/kit/catalog.ts`. Declared (not
 * defined) so this contract neither re-spells nor forks the existing union; the package supplies the
 * concrete type. A consumer that has the real catalog substitutes it; the additive kinds above are
 * the load-bearing part of THIS contract.
 */
export type ExistingDashboardNode = { readonly kind: string };

/** The new kind literals this feature adds — for the `NODE_KINDS` registration + tests. */
export const SURFACE_NODE_KINDS = [
  'nav',
  'table',
  'key-value',
  'log-stream',
  'metric',
] as const;

export type SurfaceNodeKind = (typeof SURFACE_NODE_KINDS)[number];

// INVARIANTS (covered by contract tests):
// I1. ADDITIVE-ONLY — the five new node kinds widen the existing closed `DashboardNode` union; no
//     existing kind is removed or narrowed, and the built-in projector functions
//     (renderProjectList/renderSettings/renderProjectView) keep returning valid `RenderedView`s with
//     zero changes (FR-002, NFR-002, Principle "improve additively").
// I2. NO-IFRAME — no node kind here is `iframe`; `LogStreamNode`/`console-mount` are DOM-terminal
//     slots, not frames; `assertNoIframe(view.nodes)` MUST pass for every page's `RenderedView`
//     (Principle 6, FR-016).
// I3. REGISTRY-ORDER / NO-SHADOW — built-in pages are registered before any contribution; a
//     contributed page MUST NOT override an exact built-in route, and `add` rejects a duplicate page
//     `id` and a duplicate exact route (route-collision, FR-006).
// I4. ACCUMULATE — every `UiSurfaceContribution` from every contributing plugin is folded into the
//     registry (none is dropped); a plugin contributing zero pages is a no-op (extension-point
//     accumulation semantics, FR-004/FR-009).
// I5. PURE-FROM-DATA — a page's `project(ctx)` derives its view ONLY from `ctx.data` + the package
//     kit; it performs no repo write and reads no UI code from the data repo (Principle 1, FR-011).
// I6. TIER-HONESTY — `view.tier === page.tier`; a `'cached'` page is a deterministic function of its
//     `ctx.data` (same input ⇒ same view) so the runtime may cache it (Principle 4, FR-008).
// I7. FOUR-PLACE — each added kind is registered in all four sites (union+manifest, html switch,
//     solid map, react map); the `default: never` exhaustiveness check in project-html.ts fails to
//     compile until the html `case` exists (FR-013).
// I8. MASK-BY-CONSTRUCTION — a `key-value` row with `masked: true` carries a redacted placeholder,
//     never a secret value; the IR never transports a secret (Principle 9, NFR-005, FR-014).
// I9. NAV-FROM-METADATA — the `nav` node is derived from `DashboardPage.nav` across the registry, so
//     a contributed page with `nav` metadata appears in the chrome with no extra wiring (FR-010).
// I10. NAV-COMPOSED — `serve.ts` PREPENDS the registry-derived `NavNode` as the chrome region (index 0)
//      of every served view, so `0 ui` ROUTES to + SHOWS the page and `GET …/pages` lists it; the
//      prepend leaves the page BODY untouched (FR-002 scoped to the body) and `assertNoIframe` still
//      passes (FR-033, FR-024).
// I11. RESOLVE-OWN-PROVIDER — a contributed page reaches ITS feature data via `ctx.resolve(ref)`
//      (populated by the {@link PageDataResolver} before `project(ctx)`, under the plugin's grant), NOT
//      by widening `ctx.data`; built-ins read `ctx.data` unchanged; an unbound/ungranted ref returns
//      `undefined` so the page degrades to its honest empty state, never a hard error (FR-032).
