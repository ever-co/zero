/**
 * `@ever-zero/kit-html` plugin entry — wires the render engine + renderer into the kernel.
 *
 * Authored against @ever-zero/plugin's `definePlugin` (the single typed entry point, §73). It uses the
 * REAL exported tokens/points:
 *   - `provides` the `RenderEngineRef` provider — Layer 1 (catalog + IR + validate/stream/project).
 *     The kernel binds exactly one engine per ref (§32); this is the default.
 *   - `register`s a `RenderKitContribution` on `RenderKitPoint` — the accumulating render-kit
 *     extension point (§32/§48); this is how the `site`/`app` renderer surfaces are announced.
 *
 * NOTE on tokens: the design contracts sketch a separate `RendererRef`/`A2UIInteropRef`, but the
 * FOUNDATION exports only `RenderEngineRef` (provider) + `RenderKitPoint` (extension point). We
 * bind to those real names rather than inventing tokens (the Layer-2 renderer + output-mode seams
 * are exported as plain factories from the package root for callers/other plugins to consume).
 *
 * OUTPUT-MODE LOWERING ON A REAL BOOT (018-output-modes, FR-010/FR-014 — the prereq for 004/018
 * additional render targets): the value bound under `RenderEngineRef` now implements BOTH seams at
 * once. It satisfies @ever-zero/core's loose `RenderEngine {render?, schema?}` (the kernel's provider-token
 * target — byte-identical to before on the site/project path) AND ALSO carries the richer runtime
 * view `{ kitVersion, project, lower }` (a structural superset; extra fields are permitted on the
 * loose base). Because the engine now exposes `lower`, the runtime's project stage
 * (packages/runtime/src/pipeline/project.ts `lowerForMode`, which dispatches when `typeof
 * deps.render.lower === "function"`) drives the author's `output:` mode through the kit's renderer
 * REGISTRY on a real `0 dev`/`0 build` boot — not only in tests. Before this, `RenderEngineRef` bound
 * `asCoreRenderEngine` (no `lower`, no registry), so registry-driven lowering never ran in production.
 */

import {
  RenderEngineRef,
  RenderKitPoint,
  definePlugin,
  type EverPlugin,
  type RenderKitContribution,
  type Registrar,
} from "@ever-zero/plugin";
import type { RenderEngine as CoreRenderEngine } from "@ever-zero/plugin";
import type { Catalog } from "../catalog/catalog.js";
import { defaultCatalog } from "../catalog/default-catalog.js";
import { asCoreRenderEngine } from "../engine/render-engine.js";
import { kitVersion as computeKitVersion } from "../renderer/kit-assets.js";
import type { RendererPlugin, RendererRegistry } from "../output-mode/renderer-plugin.js";
import {
  createDefaultRendererRegistry,
  createOutputModeRenderEngine,
  type OutputModeRenderEngine,
  type UnshippedModeWarning,
} from "../output-mode/output-mode-engine.js";

/**
 * The kernel/log seam the plugin emits the WARN-ON-FALLBACK signal through (018 FR-014). A minimal
 * structural `warn` sink — the kernel's logger and `console` both satisfy it — so an unshipped
 * `output: app:rsc` / `mobile` is HONEST (named, visible) rather than a silent inert degradation.
 * Side-effect only: it never changes the lowered output and never throws on the serve path (NFR-001).
 */
export interface KitHtmlLogger {
  warn(message: string): void;
}

/**
 * The value bound under `RenderEngineRef`. It is BOTH @ever-zero/core's loose `RenderEngine` (render/schema
 * — the kernel provider-token shape, unchanged) AND the runtime's richer `{ kitVersion, project, lower }`
 * view. The runtime reads `lower` to drive output-mode lowering on a real boot; a consumer that only
 * knows the loose core shape still sees `render`/`schema` exactly as before (additive, no break).
 */
export type KitHtmlBoundEngine = CoreRenderEngine & OutputModeRenderEngine;

/** Options for constructing the kit plugin (the host app may pass its own catalog + renderers). */
export interface KitHtmlPluginOptions {
  /** The catalog the render engine validates/projects against. Defaults to the built-in catalog. */
  readonly catalog?: Catalog;
  /**
   * OPT-IN additional render targets (004/018, FR-009/FR-014). Each {@link RendererPlugin} registers
   * against the SAME registry the kit ships with (`site` + `app(islands)` by default), so injecting a
   * React/RSC renderer (`app:rsc`) or a mobile-shell renderer (`mobile`) makes the author's
   * `output: app:rsc` / `mobile` actually lower through it — with NO core/kernel change. These are
   * OSS-only-default-preserving: the default boot (no injected renderers) stays inert-HTML/Solid.
   */
  readonly renderers?: readonly RendererPlugin[];
  /**
   * An explicit renderer registry to resolve modes against. When omitted the plugin builds the kit's
   * default registry ({@link createDefaultRendererRegistry}) and adds any {@link renderers}. Pass this
   * to fully control the registry (e.g. to share one across plugins); injected {@link renderers} are
   * registered onto it too.
   */
  readonly rendererRegistry?: RendererRegistry;
  /**
   * The WARN-ON-FALLBACK log sink (018 FR-014). Defaults to `console`. Emits a clear warning when a
   * route resolves a kit output mode/subMode that has NO registered renderer (the engine then falls
   * back to the inert `project` lowering) — so app:rsc/mobile without a renderer is honest, not silent.
   */
  readonly logger?: KitHtmlLogger;
}

/**
 * Build the value bound under `RenderEngineRef` for `catalog` + the resolved renderer registry. The
 * result is a UNION engine: it spreads the core `render`/`schema` surface ({@link asCoreRenderEngine},
 * byte-identical to the prior binding) and overlays the runtime's `kitVersion`/`project`/`lower`
 * (FR-010). `lower` drives the author's mode through `registry`; an unshipped mode warns via `logger`
 * and returns `undefined` so the project stage falls back safely (FR-014). Exported for tests.
 */
export function createKitHtmlEngine(
  catalog: Catalog,
  options: {
    renderers?: readonly RendererPlugin[];
    rendererRegistry?: RendererRegistry;
    logger?: KitHtmlLogger;
  } = {},
): KitHtmlBoundEngine {
  const registry = options.rendererRegistry ?? createDefaultRendererRegistry();
  for (const renderer of options.renderers ?? []) registry.register(renderer);

  const logger = options.logger ?? console;
  const onUnshippedMode = (warning: UnshippedModeWarning): void => {
    const target = warning.subMode ? `${warning.mode}:${warning.subMode}` : warning.mode;
    logger.warn(
      `[@ever-zero/kit-html] no renderer registered for output mode "${target}" ` +
        `(audience "${warning.audience}") — falling back to the inert project lowering. ` +
        `Inject a RendererPlugin for "${target}" via createKitHtmlPlugin({ renderers }) to ship it.`,
    );
  };

  // The registry-backed lower engine: kitVersion + project + lower over the resolved registry.
  const outputModeEngine = createOutputModeRenderEngine({
    kitVersion: computeKitVersion(catalog.version).hash,
    catalogId: catalog.id,
    catalogVersion: catalog.version,
    registry,
    onUnshippedMode,
  });

  // The core seam (render/schema) — byte-identical to the prior `asCoreRenderEngine(catalog)` binding,
  // so a consumer that only knows @ever-zero/core's loose `RenderEngine` is unaffected (the site/project
  // path). We OVERLAY the richer runtime surface so the runtime can `lower` on a real boot (FR-010).
  const coreEngine = asCoreRenderEngine(catalog);
  return { ...coreEngine, ...outputModeEngine };
}

/**
 * Construct the `@ever-zero/kit-html` plugin. The render engine binds to `options.catalog` (or the
 * built-in default), so an app can `createKitHtmlPlugin({ catalog: myCatalog })`. Pass
 * `renderers`/`rendererRegistry` to ship additional output targets (004/018) and `logger` to
 * route the WARN-ON-FALLBACK signal.
 */
export function createKitHtmlPlugin(options: KitHtmlPluginOptions = {}): EverPlugin {
  const catalog = options.catalog ?? defaultCatalog;
  const engine = createKitHtmlEngine(catalog, {
    ...(options.renderers ? { renderers: options.renderers } : {}),
    ...(options.rendererRegistry ? { rendererRegistry: options.rendererRegistry } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
  });

  return definePlugin({
    name: "@ever-zero/kit-html",
    provides: [
      {
        // Layer 1 — the default render engine behind RenderEngineRef (§72.4). The registry binds
        // exactly one engine per ref; this is the kit-html default (FR-015). The bound engine now
        // ALSO implements `lower` over the renderer registry, so the runtime drives the author's
        // `output:` mode on a real boot (FR-010) — not just in tests (the prereq for 004/018).
        ref: RenderEngineRef,
        impl: engine,
      },
    ],
    register(reg: Registrar): void {
      // Announce the render kit on the accumulating render-kit point (§32). All kits coexist; the
      // engine is the swappable one. `name` identifies this kit for diagnostics/selection.
      const contribution: RenderKitContribution = { name: "kit-html" };
      reg.get(RenderKitPoint).add(contribution);
    },
  });
}

/** The default plugin instance (built-in catalog), the package's default export. */
export const kitHtmlPlugin: EverPlugin = createKitHtmlPlugin();
