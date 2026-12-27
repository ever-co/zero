/**
 * @ever-zero/render-mobile — the OPT-IN mobile output renderer for Ever Zero's `output: mobile` (spec 018).
 *
 * Feature 018-output-modes (FR-006, FR-009, FR-013, FR-014; §61). The PRAGMATIC FIRST mobile path:
 * the mobile page content IS the inert web build (FR-006), so the renderer DELEGATES the HTML lowering
 * to kit-html's `site` web lowering (reuse, never re-implement), then attaches a NativeShellArtifact
 * `{ platform, webBuildRef }` describing the Capacitor wrap. A Capacitor scaffold emitter
 * (capacitor.config + www-wrapper templates) produces the FILES a build step writes to package the
 * web build into an ios/android Capacitor project referencing webBuildRef. It fills kit-html's
 * existing {@link RendererPlugin} contract for `mode: 'mobile'` — so it plugs into the output-mode
 * lowering seam with NO core/kernel change.
 *
 * HONEST MATURITY (FR-013): mobile-via-Capacitor-wrap is the pragmatic first path — so the renderer
 * reports `maturity: "pragmatic-first"`; first-class native ships behind the SAME interface later.
 *
 * SCOPE: stops at the inert web build + the NativeShellArtifact descriptor + the Capacitor scaffold
 * files. Never runs the Capacitor CLI, never compiles a native binary, pulls NO native toolchain (out
 * of CI scope). OSS-only default preserved (Constitution P8): the default `0` boot stays inert-HTML/
 * Solid; mobile is opt-in (`0 add render-mobile`).
 *
 * See Ever_Framework_Design.pdf §61/§72.4; docs/specs/018-output-modes.
 */

// The package DEFAULT export the kernel's on-disk discovery ACTUALLY loads: `defaultImport`
// (packages/kernel/src/discovery/discover.ts) unwraps `mod.default ?? mod` and requires a EverPlugin
// OBJECT with a string `name`. The named `mobileRendererEverPlugin` below is NOT a default export, so
// `mod.default` was undefined and a real boot DROPPED this opt-in renderer (`0 add @ever-zero/render-mobile`
// never bound). Re-export it as the default too (additive — the named export stays).
export { mobileRendererEverPlugin as default } from "./plugin.js";
// --- Plugin entry (the default export-equivalent for kernel discovery) -------
export {
  createMobileRendererEverPlugin,
  mobileRendererEverPlugin,
  collectRenderKitRenderers,
  isRendererKitContribution,
  type MobileRendererEverPluginOptions,
  type RendererKitContribution,
} from "./plugin.js";

// --- The RendererPlugin (output-mode lowering seam for `mobile`) -------------
export {
  createMobileRendererPlugin,
  mobileRendererPlugin,
  emitScaffoldForArtifact,
  synthesizeWebBuildRef,
  RENDER_MOBILE_DESCRIPTION,
  WEB_BUILD_REF_PREFIX,
  type MobileRendererOptions,
} from "./render-mobile.js";

// --- The Capacitor scaffold emitter (the wrap's www + config templates) ------
export {
  capacitorConfig,
  emitCapacitorScaffold,
  scaffoldReadme,
  wwwIndexHtml,
  type CapacitorScaffoldOptions,
  type ScaffoldFile,
} from "./shell/capacitor-scaffold.js";
