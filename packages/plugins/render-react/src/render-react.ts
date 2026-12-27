/**
 * `@ever-zero/render-react` — the OPT-IN React renderer for the `app` output mode's `rsc` sub-mode.
 *
 * Feature 004-render-ir + 018-output-modes (FR-009, FR-011, FR-013, FR-014; §58/§61). This is the
 * ecosystem renderer: it lowers the ONE IR (UIPlan) to React via `react-dom/server`'s
 * `renderToStaticMarkup` — a DETERMINISTIC, indexable HTML string with NO hydration markers
 * (`data-reactroot`-free, NFR-001/NFR-004) — carrying the SAME `data-ever-*` identity + island hook
 * attributes as the inert kit-html default site lowering (the structural parity guarantee). It fills
 * the existing {@link RendererPlugin} contract (kit-html's output-mode lowering seam) for
 * `(mode: 'app', subMode: 'rsc')`, so NO core/kernel change is required — kit-html resolves it from
 * the renderer registry once injected (see ./plugin.ts).
 *
 * HONEST MATURITY (FR-013, §61 "Honest status"): this is React SSR-to-STRING (works, indexable,
 * deterministic) — NOT true React Server Components (streaming RSC payloads / server-action wiring),
 * which is deferred to v2. The plugin therefore reports `maturity: "experimental"` and a description
 * that says so, so `0 targets` reads it back honestly rather than overclaiming `first-class`.
 *
 * OSS-only default preserved (Constitution P8; OSS-default rule): react/react-dom are OPTIONAL
 * peer dependencies loaded LAZILY only when `lower()` runs; the default `0` boot (no injected
 * renderer) stays inert-HTML/Solid and never pulls React in. Invoking `lower()` without React present
 * throws ONE clear, typed {@link ReactRendererError} (see ./react-loader.ts).
 */

import type {
  HydrationLevel,
  IslandRef,
  LowerInput,
  LowerResult,
  MaturityStatus,
  RendererPlugin,
} from "@ever-zero/kit-html";
import { loadReact } from "./react-loader.js";
import {
  renderPlanToReact,
  type ReactComponentMap,
  type ReactWalkOptions,
} from "./react-components.js";

export { ReactRendererError } from "./react-loader.js";
export type { LoadedReact, ReactDomServerLike, ReactLike } from "./react-loader.js";
export {
  DEFAULT_REACT_COMPONENTS,
  renderPlanToReact,
  type ReactComponentMap,
  type ReactNodeLike,
  type ReactTemplate,
  type ReactTemplateContext,
  type ReactWalkOptions,
  type ReactWalkResult,
} from "./react-components.js";

/** The output mode this renderer serves (the `app` mode). */
const RENDER_MODE = "app" as const;
/** The `app` sub-mode this renderer serves (full/React, opt-in vs the Solid islands default). */
const RENDER_SUBMODE = "rsc" as const;
/**
 * The hydration level this target produces. `rsc` lowers to FULL hydration in the output-mode model
 * (kit-html `hydrationFor('app','rsc') === 'full'`); we report the same so the maturity read-out and
 * the route resolution agree.
 */
const RENDER_HYDRATION: HydrationLevel = "full";
/**
 * HONEST maturity (FR-013): React SSR-to-string works today; full RSC is deferred. `experimental` is
 * the truthful value `0 targets` surfaces — not `first-class` (which would overclaim true RSC).
 */
const RENDER_MATURITY: MaturityStatus = "experimental";

/** Human-readable target description `0 targets` can print alongside the maturity (honest phrasing). */
export const RENDER_REACT_DESCRIPTION =
  "React SSR (renderToStaticMarkup → deterministic, indexable HTML); full React Server Components " +
  "deferred to v2.";

/** Options for {@link createReactRendererPlugin} (forwarded to the React walk; all additive). */
export interface ReactRendererOptions {
  /** Per-component template OVERLAY merged over the built-in React registry (additive). */
  readonly components?: ReactComponentMap;
  /** href/text prop vocabulary + depth bound forwarded to the walk (default to kit-html's vocab). */
  readonly walk?: Omit<ReactWalkOptions, "components">;
}

/**
 * Build the OPT-IN React `RendererPlugin` for `(app, rsc)`. Registered against kit-html's renderer
 * registry (via ./plugin.ts's `RenderKitContribution`), so an author's `output: app:rsc` lowers
 * through it with no core change. `lower` loads React lazily and throws a typed
 * {@link ReactRendererError} if the optional peers are absent — never a cryptic module error.
 */
export function createReactRendererPlugin(options: ReactRendererOptions = {}): RendererPlugin {
  return {
    mode: RENDER_MODE,
    subMode: RENDER_SUBMODE,
    hydration: RENDER_HYDRATION,
    maturity: RENDER_MATURITY,
    async lower(input: LowerInput): Promise<LowerResult> {
      // Lazy, install-safe React load — the ONLY place react/react-dom are resolved. Throws a clear
      // typed error (not ERR_MODULE_NOT_FOUND) when the optional peers are missing.
      const { react, server } = await loadReact();
      const walkOptions: ReactWalkOptions = {
        ...(options.walk ?? {}),
        ...(options.components ? { components: options.components } : {}),
      };
      const { element, islands } = renderPlanToReact(
        react.createElement.bind(react),
        input.plan,
        walkOptions,
      );
      // renderToStaticMarkup → a DETERMINISTIC, hydration-marker-free, indexable HTML string (NFR-001/
      // NFR-004). NO inline executable <script>, NO <iframe> — the inert no-iframe contract holds on
      // the React surface too (Constitution P6); interactive nodes are surfaced as island REFS only.
      const html = server.renderToStaticMarkup(element);
      const result: LowerResult = { html, islands: islands as readonly IslandRef[] };
      return result;
    },
  };
}

/** The default React renderer plugin instance (built-in React component registry). */
export const reactRendererPlugin: RendererPlugin = createReactRendererPlugin();
