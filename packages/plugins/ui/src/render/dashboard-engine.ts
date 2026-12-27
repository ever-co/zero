/**
 * The DEFAULT dashboard render engine — a `RenderEngine`-shaped adapter that projects the dashboard
 * `DashboardNode` IR to inert HTML, so the request-time render path (render-through-engine.ts) has a
 * creds-free engine to drive when no other `RenderEngineRef` is resolved (019 FR-010/FR-017).
 *
 * WHY a dedicated engine: the framework's default `RenderEngineRef` (`@ever-zero/kit-html`) validates and
 * projects against its OWN json-render catalog — a DIFFERENT component set than this package's
 * `DashboardNode` catalog (kit/catalog.ts). Feeding the dashboard IR into that engine would fail its
 * catalog validation and hit its repair/fallback, NOT the dashboard's HTML. This engine is the
 * DashboardNode-catalog-aware projector: it renders THIS package's IR, over the SAME two-layer cache
 * + tiers a normal route uses. It is the honest, self-contained default (Principle 5) — a host may
 * still swap in a bespoke DashboardNode engine behind the same seam.
 *
 * The engine reuses the audited, dependency-free {@link projectDashboardHtml} serializer as its
 * lowering — every model-derived value stays escaped, no iframe is ever emitted, links stay internal
 * (NFR-002, Principle 6). So routing THROUGH this engine produces byte-identical HTML to the
 * hand-rolled fallback for the SAME view + assets — the difference is provenance: this path is
 * cache-first and reports the served tier + hit layer, a real Ever Zero render.
 */

import { CATALOG } from './kit/catalog.js';
import type { DashboardNode } from './kit/catalog.js';
import { projectDashboardHtml } from './project-html.js';
import type { HydrationAssets } from './project-html.js';
import type { RenderedView } from './render-dashboard.js';
import type { DashboardRenderEngine } from './render-through-engine.js';

/**
 * A dashboard render engine ALSO exposing its kit version + the loose `@ever-zero/core` render seam, so it
 * satisfies BOTH {@link DashboardRenderEngine} (the request-time path) AND a `RenderEngineRef`-bound
 * provider (a host that binds it behind the framework token). `render(ir, opts)` returns the HTML
 * string; a caller that lacks the `{ view }` option (a generic `RenderEngine` consumer) is handled
 * by wrapping the raw nodes in a minimal view.
 */
export interface DashboardEngine extends DashboardRenderEngine {
  /** The dashboard kit version this engine projects against (the cache-key field, §10). */
  readonly kitVersion: string;
}

/** Options for {@link createDashboardEngine}. */
export interface CreateDashboardEngineOptions {
  /**
   * OPTIONAL hydration assets threaded into the projected HTML (the client CSS/JS + embedded view
   * JSON) — identical to the `assets` argument {@link projectDashboardHtml} already takes. Absent ⇒
   * the dependency-free inert HTML (byte-identical to the no-assets fallback). A function so the
   * server can supply per-request token-gated URLs.
   */
  readonly assets?: () => HydrationAssets | undefined;
}

/** The fallback title for a raw-nodes render lacking a full {@link RenderedView} context. */
const RAW_RENDER_TITLE = 'Dashboard';

/**
 * Build the default DashboardNode render engine. The returned engine's `render(nodes, { view })`
 * lowers the IR to inert HTML via {@link projectDashboardHtml}, carrying the optional hydration
 * assets. It is pure + synchronous + deterministic for a given `(view, assets)` — the request-time
 * cache path keys on the IR, so the same view is an L1 hit with no re-render.
 */
export function createDashboardEngine(
  options: CreateDashboardEngineOptions = {},
): DashboardEngine {
  return {
    kitVersion: CATALOG.version,
    render(
      ir: readonly DashboardNode[],
      opts: { audience: 'human-html'; view: RenderedView; assets?: HydrationAssets },
    ): string {
      // The full view (route/title/tier) drives the document shell; when a bare-nodes caller omits
      // it, synthesise a minimal cached-tier view so the serializer still emits a valid document.
      const view: RenderedView =
        opts?.view ??
        ({ route: '/', title: RAW_RENDER_TITLE, tier: 'cached', nodes: [...ir] } as RenderedView);
      // Per-request assets (threaded through the render opts) win over the engine's default assets
      // factory; absent both, the dependency-free inert HTML (byte-identical to the no-assets path).
      const assets = opts?.assets ?? options.assets?.();
      return assets ? projectDashboardHtml(view, assets) : projectDashboardHtml(view);
    },
  };
}
