/**
 * The ordered `DashboardPage` registry — the seam that replaces `serve.ts`'s hardcoded
 * `view(route)` if/else switch (spec 048 FR-001/FR-005/FR-006, §67/§72.8).
 *
 * A "page" is a declarative descriptor: a stable id, a route (an exact string or a `{ pattern }`
 * RegExp whose FIRST capture group is the path parameter, mirroring the historical
 * `PROJECT_ROUTE_RE`), a title, optional nav placement, a cache tier, and a `project(ctx)`
 * projector returning the existing `RenderedView` IR. Lookup is FIRST-MATCH in registration order;
 * built-in pages register FIRST (see ./built-in-pages.ts) so a contribution can never shadow an
 * exact built-in route (FR-006, invariant I3). `add` rejects a duplicate page `id` and a duplicate
 * EXACT string route with a typed {@link DuplicatePageError}; two overlapping `{ pattern }` routes
 * are allowed (first-match wins — the shipped provisional default of the pattern-collision
 * clarification, routed to Governance).
 *
 * FR-032 — the `PageDataResolver` seam: `PageContext` carries a typed `resolve(ref)` accessor a
 * CONTRIBUTED page uses to reach ITS OWN provider's data (deployments/logs/secrets/domains — none
 * of which lives in the whole-workspace `ctx.data`). {@link createPageDataResolver} builds it from
 * an OPTIONAL bindings source (the kernel's boot-resolved `provides[<Ref>]` bindings; the request
 * path never re-resolves). An unbound/ungranted ref returns `undefined` — the page renders its
 * honest empty state (e.g. `TableNode.emptyText`), never a hard "not provisioned" error — and a
 * THROWING bindings source is isolated into the same visible-degradation path (the shipped default
 * of the unbound-ref clarification). Built-in pages keep reading `ctx.data` UNCHANGED (NFR-002).
 *
 * These shapes are the in-source vendoring of docs/specs/048-ui-surface-contributions/contracts/
 * ui-surface.ts (contracts are vendored, never imported from docs/specs — CLAUDE.md Known Gotchas).
 */

import type { ProviderRef } from '@ever-zero/plugin';
import type { RenderedView } from './render-dashboard.js';

/** The cache tier a page declares — the string form of `RenderTier` (048 FR-008, Principle 4). */
export type PageTier = 'cached' | 'live';

/**
 * A route matcher. A plain `string` matches a path exactly (`'/settings'`); a `{ pattern }` form
 * carries a `RegExp` whose first capture group (if any) is the path parameter.
 */
export type PageRoute = string | { readonly pattern: RegExp };

/**
 * A provider-ref-shaped token `ctx.resolve` accepts: the kernel's phantom-typed `ProviderRef<T>`
 * (from @ever-zero/plugin) or any structurally-compatible `{ id }` carrier with the optional `__provided`
 * phantom (the contract's loose spelling). Only `id` is read at runtime.
 */
export type PageProviderRef<T> = ProviderRef<T> | { readonly id: string; readonly __provided?: () => T };

/**
 * The context handed to a page's `project()` when a request resolves to it (048 FR-005/FR-032).
 * `data` is the read-only workspace/single-project model (UNCHANGED for built-ins — Principle 1);
 * `resolve(ref)` is populated by the registry's {@link PageDataResolver} step immediately BEFORE
 * `project(ctx)` so a contributed page renders from ITS provider's data. Additive: new optional
 * fields may be added later without breaking existing pages.
 */
export interface PageContext {
  /** The matched route as requested (e.g. `'/projects/acme-careers'`). Always present. */
  readonly route: string;
  /** The first capture group of a `{ pattern }` route, percent-decoded; `undefined` otherwise. */
  readonly param?: string;
  /** The read-only data the page renders from (the resolved workspace model). MUST NOT be mutated. */
  readonly data: unknown;
  /** Build a token-gated loopback WebSocket URL for a named live mount (console / log-stream). */
  socketUrl(name: string): string;
  /**
   * Resolve the kernel-bound provider for a `*ProviderRef` (FR-032). Returns `undefined` for an
   * unbound/ungranted ref (shipped default) so the page degrades to its honest empty state, never
   * a hard error. Built-in pages do not call this.
   */
  resolve<T>(ref: PageProviderRef<T>): T | undefined;
}

/**
 * A dashboard page descriptor (048 FR-005). Built-ins register themselves with these; contributed
 * pages arrive via {@link UiSurfaceContribution}. INVARIANT: a page produces its view PURELY from
 * `ctx.data` / `ctx.resolve` + the package kit (Principle 1, FR-011) and its `RenderedView` must
 * contain no iframe-kind node (Principle 6 — `assertNoIframe`).
 */
export interface DashboardPage {
  /** Stable, unique page id (e.g. `'projects'`, `'deployments'`). MUST be unique in the registry. */
  readonly id: string;
  /** The route this page answers (exact string or a `{ pattern }` RegExp). */
  readonly route: PageRoute;
  /** Human/agent-facing title for the view + nav label fallback. */
  readonly title: string;
  /** Optional navigation placement (048 FR-010); `order` sorts within a `group` ascending. */
  readonly nav?: { readonly group: string; readonly label: string; readonly order?: number };
  /** The cache tier the page renders at (FR-008). */
  readonly tier: PageTier;
  /**
   * Project the page's `RenderedView` from `ctx`. MUST NOT perform a mutation as a render side
   * effect (renders are GET-shaped). NOTE: the standalone loopback server's request path is
   * synchronous — an async (Promise-returning) projector is isolated into the page's degraded
   * view by {@link projectPageView} (a documented seam a future async dispatch can widen).
   */
  project(ctx: PageContext): RenderedView | Promise<RenderedView>;
}

/** A plugin's contribution of dashboard pages (048 FR-003/FR-004; kernel twin: `UiSurfacePoint`). */
export interface UiSurfaceContribution {
  /** The contributing plugin's name (e.g. `'@ever-zero/deploy-node'`). */
  readonly plugin: string;
  /** The pages the plugin contributes. */
  readonly pages: readonly DashboardPage[];
}

/** The plugin a built-in page is attributed to (the dashboard itself, 048 FR-024). */
export const BUILT_IN_PLUGIN = '@ever-zero/plugin-ui';

/** A registered page + its contributing-plugin attribution (built-ins → {@link BUILT_IN_PLUGIN}). */
export interface RegisteredPage {
  readonly page: DashboardPage;
  readonly plugin: string;
}

/** A successful route match: the first-registered matching page + its decoded parameter. */
export interface PageMatch extends RegisteredPage {
  /** The percent-decoded first capture group of a pattern route (raw on malformed encoding). */
  readonly param?: string;
}

/** Why {@link DashboardPageRegistry.add} rejected a page (048 FR-006 — reject, never shadow). */
export type DuplicatePageReason = 'duplicate-id' | 'duplicate-exact-route';

/** Typed rejection for a duplicate page id / duplicate exact route (048 FR-006). */
export class DuplicatePageError extends Error {
  readonly reason: DuplicatePageReason;
  readonly pageId: string;
  constructor(reason: DuplicatePageReason, pageId: string, detail: string) {
    super(`Page registration rejected (${reason}) for '${pageId}': ${detail}`);
    this.name = 'DuplicatePageError';
    this.reason = reason;
    this.pageId = pageId;
  }
}

/**
 * The ordered, first-match page registry `serve.ts` iterates instead of the if/else switch
 * (048 FR-001). Built-ins register first so contributions cannot shadow them (I3).
 */
export interface DashboardPageRegistry {
  /**
   * Register a page under a contributing plugin (default: {@link BUILT_IN_PLUGIN}). Throws a typed
   * {@link DuplicatePageError} on a duplicate `id` or a duplicate EXACT string route (FR-006). An
   * overlapping `{ pattern }` route is allowed — first-match wins in registration order.
   */
  add(page: DashboardPage, plugin?: string): void;
  /** Resolve a request path to the first matching page (+ decoded param), or `null` (unknown). */
  match(path: string): PageMatch | null;
  /** The registered pages in order — the source for the nav + the `…/pages` endpoint. */
  pages(): readonly DashboardPage[];
  /** The registered pages WITH plugin attribution, in order (048 FR-024). */
  entries(): readonly RegisteredPage[];
}

/** Percent-decode a captured path parameter, falling back to the raw segment (mirrors serve.ts). */
function decodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Create an empty ordered {@link DashboardPageRegistry} (048 FR-001/FR-006). */
export function createPageRegistry(): DashboardPageRegistry {
  const entries: RegisteredPage[] = [];
  const ids = new Set<string>();
  const exactRoutes = new Set<string>();

  return {
    add(page, plugin = BUILT_IN_PLUGIN) {
      if (ids.has(page.id)) {
        throw new DuplicatePageError('duplicate-id', page.id, 'a page with this id is already registered');
      }
      if (typeof page.route === 'string' && exactRoutes.has(page.route)) {
        throw new DuplicatePageError(
          'duplicate-exact-route',
          page.id,
          `the exact route '${page.route}' is already registered`,
        );
      }
      ids.add(page.id);
      if (typeof page.route === 'string') exactRoutes.add(page.route);
      entries.push({ page, plugin });
    },

    match(path) {
      for (const entry of entries) {
        const route = entry.page.route;
        if (typeof route === 'string') {
          if (route === path) return { ...entry };
          continue;
        }
        const m = route.pattern.exec(path);
        if (m) {
          const captured = m[1];
          return captured !== undefined ? { ...entry, param: decodeParam(captured) } : { ...entry };
        }
      }
      return null;
    },

    pages() {
      return entries.map((e) => e.page);
    },

    entries() {
      return [...entries];
    },
  };
}

/** One contribution page the fold skipped, with its typed reason (visible degradation, not a 500). */
export interface RejectedContributionPage {
  readonly plugin: string;
  readonly pageId: string;
  readonly reason: DuplicatePageReason;
  readonly message: string;
}

/** The fold outcome: how many pages joined the registry + the per-page diagnostics for the rest. */
export interface FoldResult {
  readonly added: number;
  readonly rejected: readonly RejectedContributionPage[];
}

/**
 * Fold `UiSurfaceContribution`s into a registry AFTER the built-ins (048 FR-004, invariant I4).
 * Every page from every contribution is attempted in order (accumulation — none is dropped except
 * a registry-rejected duplicate); a rejected page is reported distinctly and SKIPPED so one bad
 * contribution never breaks the dashboard boot (Edge Cases: reject distinctly, degrade visibly).
 * The kernel-boot wiring (or a host/CLI) calls this with the accumulated `UiSurfacePoint` items.
 */
export function foldContributions(
  registry: DashboardPageRegistry,
  contributions: readonly UiSurfaceContribution[],
): FoldResult {
  let added = 0;
  const rejected: RejectedContributionPage[] = [];
  for (const contribution of contributions) {
    for (const page of contribution.pages) {
      try {
        registry.add(page, contribution.plugin);
        added += 1;
      } catch (err) {
        const reason = err instanceof DuplicatePageError ? err.reason : 'duplicate-id';
        rejected.push({
          plugin: contribution.plugin,
          pageId: page.id,
          reason,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }
  return { added, rejected };
}

// ─────────────────────────────────────────────────────────────────────────────
// PageDataResolver (048 FR-032) — the per-page data-resolution step run BEFORE project(ctx).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The OPTIONAL source of boot-resolved provider bindings the resolver reads: either a plain map of
 * `ref.id → provider instance`, or a function `(refId, plugin) → provider | undefined` for a host
 * that scopes bindings per contributing plugin (the least-privilege grant seam, NFR-003). The
 * standalone loopback server has no kernel — with no bindings supplied every ref resolves to
 * `undefined` and pages render their honest empty states (creds-free by default).
 */
export type PageProviderBindings =
  | Readonly<Record<string, unknown>>
  | ((refId: string, plugin: string) => unknown);

/**
 * The named per-page data-resolution seam (048 FR-032) — 049–053 reference `PageDataResolver` /
 * `ctx.resolve` VERBATIM. The registry runner invokes `resolverFor(entry)` immediately BEFORE
 * `page.project(ctx)` to populate `ctx.resolve` under the contributing plugin's grant.
 */
export interface PageDataResolver {
  /** Build the `resolve` accessor for one registered page's render. */
  resolverFor(entry: RegisteredPage): <T>(ref: PageProviderRef<T>) => T | undefined;
}

/**
 * Build a {@link PageDataResolver} over an optional bindings source. Fail-soft by construction:
 * an unbound ref, a malformed ref, or a THROWING bindings source all yield `undefined` (the page's
 * honest empty state — never a hard "not provisioned" error, never a 500; the shipped default of
 * the FR-032 unbound-ref clarification, routed to Governance behind this seam).
 */
export function createPageDataResolver(bindings?: PageProviderBindings): PageDataResolver {
  return {
    resolverFor(entry) {
      return <T>(ref: PageProviderRef<T>): T | undefined => {
        if (!bindings) return undefined;
        const id = (ref as { id?: unknown })?.id;
        if (typeof id !== 'string' || id === '') return undefined;
        try {
          const value =
            typeof bindings === 'function' ? bindings(id, entry.plugin) : bindings[id];
          return value === undefined ? undefined : (value as T);
        } catch {
          // A throwing resolver degrades exactly like an unbound ref (visible degradation).
          return undefined;
        }
      };
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Safe page projection — one bad page must not break the whole dashboard render.
// ─────────────────────────────────────────────────────────────────────────────

/** Build the honest degraded view for a page whose projector failed (Edge Cases, 048). */
function degradedView(page: DashboardPage, route: string, detail: string): RenderedView {
  return {
    route,
    title: page.title,
    tier: page.tier,
    nodes: [
      { kind: 'heading', level: 1, text: page.title },
      { kind: 'alert', tone: 'error', title: 'This page failed to render.', body: detail },
    ],
  } as RenderedView;
}

/**
 * Run the full per-request page pipeline: build the context (populating `ctx.resolve` via the
 * {@link PageDataResolver} — FR-032), then `page.project(ctx)`, ISOLATING a throwing projector
 * into the page's honest degraded view (an alert, never a 500 / a broken dashboard). A
 * Promise-returning projector degrades the same way on this synchronous request path (documented
 * seam — a future async dispatch can await instead).
 */
export function projectPageView(
  match: PageMatch,
  ctx: Omit<PageContext, 'resolve'>,
  resolver: PageDataResolver,
): RenderedView {
  const resolve = resolver.resolverFor(match);
  const fullCtx: PageContext = {
    route: ctx.route,
    ...(ctx.param !== undefined ? { param: ctx.param } : {}),
    data: ctx.data,
    socketUrl: (name) => ctx.socketUrl(name),
    resolve,
  };
  try {
    const out = match.page.project(fullCtx);
    if (out !== null && typeof (out as PromiseLike<RenderedView>)?.then === 'function') {
      return degradedView(
        match.page,
        ctx.route,
        'This page renders asynchronously, which the local dashboard request path does not support yet.',
      );
    }
    return out as RenderedView;
  } catch (err) {
    return degradedView(match.page, ctx.route, err instanceof Error ? err.message : String(err));
  }
}
