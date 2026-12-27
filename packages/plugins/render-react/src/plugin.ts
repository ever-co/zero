/**
 * `@ever-zero/render-react` plugin entry — registers the React `RendererPlugin` on the render-kit point.
 *
 * Feature 004-render-ir + 018-output-modes (FR-009/FR-014; §32/§48). Authored against @ever-zero/plugin's
 * `definePlugin` (the single typed entry point, §73). The plugin `register`s ONE render-kit
 * contribution on the accumulating `RenderKitPoint` (§32 — all render-kit contributions coexist). The
 * contribution is a `RenderKitContribution` (the loose `{ name? }` shape the point is typed against)
 * STRUCTURALLY EXTENDED with a `renderer` field carrying this package's {@link reactRendererPlugin}
 * (extra fields are permitted on the loose base — NO core/kernel change). When `@ever-zero/render-react`
 * is named in `ever.yml` `plugins:`, the kit-html prereq's assembly collects these contributions
 * ({@link collectRenderKitRenderers}) and feeds them to `createKitHtmlPlugin({ renderers })`, so the
 * author's `output: app:rsc` lowers through React — with NO core change (the seam kit-html already
 * exposes via `KitHtmlPluginOptions.renderers`).
 *
 * OSS-only default (Constitution P8): merely LOADING / registering this plugin never resolves React
 * (the renderer loads react/react-dom lazily only when `lower()` runs), so the default boot stays
 * inert-HTML/Solid and a missing optional peer never breaks install or boot.
 */

import {
  definePlugin,
  RenderKitPoint,
  type EverPlugin,
  type Registrar,
  type RenderKitContribution,
} from "@ever-zero/plugin";
import type { RendererPlugin } from "@ever-zero/kit-html";
import { createReactRendererPlugin, reactRendererPlugin } from "./render-react.js";

/**
 * A {@link RenderKitContribution} structurally extended with the {@link RendererPlugin} this kit
 * announces. The base point is typed loosely (`{ name? }`), so the extra `renderer` field rides along
 * with no core change; kit-html's assembly reads it back via {@link collectRenderKitRenderers}.
 */
export interface RendererKitContribution extends RenderKitContribution {
  readonly renderer: RendererPlugin;
}

/** Type guard: a {@link RenderKitContribution} that carries a {@link RendererPlugin}. */
export function isRendererKitContribution(
  contribution: RenderKitContribution,
): contribution is RendererKitContribution {
  const r = (contribution as Partial<RendererKitContribution>).renderer;
  return (
    typeof r === "object" &&
    r !== null &&
    typeof (r as RendererPlugin).mode === "string" &&
    typeof (r as RendererPlugin).lower === "function"
  );
}

/**
 * Collect every {@link RendererPlugin} announced by the accumulated render-kit contributions — the
 * helper kit-html's plugin assembly uses to gather opt-in renderers (React/RSC, mobile, …) off the
 * `RenderKitPoint` and pass them to `createKitHtmlPlugin({ renderers })`. Returns them in
 * contribution order (deterministic); contributions without a `renderer` (e.g. the bare `kit-html`
 * kit announcement) are ignored.
 */
export function collectRenderKitRenderers(
  contributions: readonly RenderKitContribution[],
): RendererPlugin[] {
  return contributions.filter(isRendererKitContribution).map((c) => c.renderer);
}

/** Options for {@link createReactRendererEverPlugin}. */
export interface ReactRendererEverPluginOptions {
  /** A pre-built renderer to register (e.g. `createReactRendererPlugin({ components })`). */
  readonly renderer?: RendererPlugin;
}

/**
 * Construct the `@ever-zero/render-react` plugin. It contributes ONE {@link RendererKitContribution}
 * (`name: "react"`) carrying the React renderer on the `RenderKitPoint`. Pass `renderer` to register
 * a customized renderer (e.g. `createReactRendererPlugin({ components })`).
 */
export function createReactRendererEverPlugin(
  options: ReactRendererEverPluginOptions = {},
): EverPlugin {
  const renderer = options.renderer ?? reactRendererPlugin;
  return definePlugin({
    name: "@ever-zero/render-react",
    register(reg: Registrar): void {
      const contribution: RendererKitContribution = { name: "react", renderer };
      reg.get(RenderKitPoint).add(contribution);
    },
  });
}

/** The default plugin instance (built-in React renderer), the package's default export. */
export const reactRendererEverPlugin: EverPlugin = createReactRendererEverPlugin();

export { createReactRendererPlugin, reactRendererPlugin } from "./render-react.js";
