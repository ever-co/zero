/**
 * `@ever-zero/render-mobile` plugin entry — registers the mobile `RendererPlugin` on the render-kit point.
 *
 * Feature 018-output-modes (FR-006/FR-009/FR-014; §32/§48). Authored against @ever-zero/plugin's
 * `definePlugin` (the single typed entry point, §73). The plugin `register`s ONE render-kit
 * contribution on the accumulating `RenderKitPoint` (§32 — all render-kit contributions coexist). The
 * contribution is a `RenderKitContribution` (the loose `{ name? }` shape the point is typed against)
 * STRUCTURALLY EXTENDED with a `renderer` field carrying this package's {@link mobileRendererPlugin}
 * (extra fields are permitted on the loose base — NO core/kernel change). This mirrors EXACTLY the
 * seam @ever-zero/render-react uses; kit-html's assembly collects these contributions and feeds them to
 * `createKitHtmlPlugin({ renderers })`, so an author's `output: mobile` lowers through this renderer
 * with NO core change.
 *
 * OSS-only default (Constitution P8): merely LOADING / registering this plugin never pulls a native
 * toolchain or renders anything — the default boot stays inert-HTML/Solid, and `mobile` only lowers
 * through this renderer when the author selects it.
 */

import {
  definePlugin,
  RenderKitPoint,
  type EverPlugin,
  type Registrar,
  type RenderKitContribution,
} from "@ever-zero/plugin";
import type { RendererPlugin } from "@ever-zero/kit-html";
import { createMobileRendererPlugin, mobileRendererPlugin } from "./render-mobile.js";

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

/** Options for {@link createMobileRendererEverPlugin}. */
export interface MobileRendererEverPluginOptions {
  /** A pre-built renderer to register (e.g. `createMobileRendererPlugin({ platform: 'ios' })`). */
  readonly renderer?: RendererPlugin;
}

/**
 * Construct the `@ever-zero/render-mobile` plugin. It contributes ONE {@link RendererKitContribution}
 * (`name: "mobile"`) carrying the mobile renderer on the `RenderKitPoint`. Pass `renderer` to register
 * a customized renderer (e.g. `createMobileRendererPlugin({ platform: 'ios' })`).
 */
export function createMobileRendererEverPlugin(
  options: MobileRendererEverPluginOptions = {},
): EverPlugin {
  const renderer = options.renderer ?? mobileRendererPlugin;
  return definePlugin({
    name: "@ever-zero/render-mobile",
    register(reg: Registrar): void {
      const contribution: RendererKitContribution = { name: "mobile", renderer };
      reg.get(RenderKitPoint).add(contribution);
    },
  });
}

/** The default plugin instance (built-in mobile renderer), the package's default export. */
export const mobileRendererEverPlugin: EverPlugin = createMobileRendererEverPlugin();

export { createMobileRendererPlugin, mobileRendererPlugin } from "./render-mobile.js";
