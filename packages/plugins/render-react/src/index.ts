/**
 * @ever-zero/render-react — the OPT-IN React renderer for Ever Zero's `output: app` sub-mode `rsc`.
 *
 * Feature 004-render-ir + 018-output-modes (FR-009, FR-011, FR-013, FR-014; §58/§61). React is the
 * ECOSYSTEM renderer: this package lowers the ONE IR (UIPlan) to a React element tree over the SAME
 * catalog vocabulary as the inert kit-html default (Hero/Card/Button/List/Nav/Link/…), then emits a
 * DETERMINISTIC, indexable HTML string via `react-dom/server` `renderToStaticMarkup` (NO hydration
 * markers — NFR-001/NFR-004), carrying the SAME `data-ever-*` identity + island hook attributes as
 * the kit-html site lowering (structural parity). It fills kit-html's existing {@link RendererPlugin}
 * contract for `(app, rsc)` — so it plugs into the output-mode lowering seam with NO core/kernel
 * change.
 *
 * HONEST MATURITY (FR-013): this is React SSR-to-STRING (works), NOT true React Server Components
 * (full streaming RSC + server actions are deferred to v2) — so the renderer reports
 * `maturity: "experimental"` and a description that says so.
 *
 * OSS-only default (Constitution P8; OSS-default rule): react/react-dom are OPTIONAL peer
 * dependencies loaded LAZILY only when `lower()` runs. The package installs + loads without them; the
 * default `0` boot stays inert-HTML/Solid; invoking `lower()` without React throws ONE clear typed
 * {@link ReactRendererError}.
 *
 * See Ever_Framework_Design.pdf §58/§58.1/§61/§72.4; docs/specs/004-render-ir, 018-output-modes.
 */

// --- Plugin entry (the default export-equivalent for kernel discovery) -------
export {
  createReactRendererEverPlugin,
  reactRendererEverPlugin,
  collectRenderKitRenderers,
  isRendererKitContribution,
  type ReactRendererEverPluginOptions,
  type RendererKitContribution,
} from "./plugin.js";
// The package DEFAULT export the kernel's on-disk discovery ACTUALLY loads: `defaultImport`
// (packages/kernel/src/discovery/discover.ts) unwraps `mod.default ?? mod` and requires a EverPlugin
// OBJECT with a string `name`. The named `reactRendererEverPlugin` above is NOT a default export, so
// `mod.default` was undefined and a real boot DROPPED this opt-in renderer (`0 add @ever-zero/render-react`
// never bound). Re-export it as the default too (additive — the named export stays).
export { reactRendererEverPlugin as default } from "./plugin.js";

// --- The RendererPlugin (output-mode lowering seam for `app:rsc`) ------------
export {
  createReactRendererPlugin,
  reactRendererPlugin,
  RENDER_REACT_DESCRIPTION,
  type ReactRendererOptions,
} from "./render-react.js";

// --- The React component map + walk (the kit-html DEFAULT_TEMPLATES analogue) -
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

// --- The lazy, install-safe React loader + its typed error -------------------
export {
  loadReact,
  ReactRendererError,
  type LoadedReact,
  type ReactDomServerLike,
  type ReactLike,
} from "./react-loader.js";
