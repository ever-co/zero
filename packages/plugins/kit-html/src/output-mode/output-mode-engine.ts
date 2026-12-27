/**
 * The output-mode RenderEngine adapter (018-output-modes, FR-010): wire the author's resolved
 * `output:` mode into the kit's renderer REGISTRY so the mode selects the lowering TARGET at serve
 * time (`site` static HTML vs `app` islands), with a SAFE fallback for unshipped modes (Q1).
 *
 * The runtime calls `RenderEngine.lower(plan, audience, mode, subMode?)` (a STRUCTURAL contract — the
 * runtime keeps modes as bare strings and never imports a kit; §75.3, P8). This module fills that
 * structural shape from the kit side: it owns the registry (site + app-islands plugins by default),
 * resolves the renderer via `lookup`, runs its `LowerResult`, and wraps the result as the runtime's
 * `{ body, contentType }` projection. When no renderer is registered for a mode (or the mode is not a
 * kit mode at all), `lower` returns `undefined` so the runtime falls back to the inert `project`
 * lowering — the documented Q1 safe fallback for unshipped targets (FR-014).
 *
 * Layering: kit-html depends on @ever-zero/core, never @ever-zero/runtime, so the runtime types below are
 * declared STRUCTURALLY here (the same shape the runtime's e2e host adapter hand-rolls). The
 * returned object satisfies the runtime's `RenderEngine` by structure.
 */

import type { PlanNode } from "@ever-zero/core";
import { nodeFromCore } from "../ir/from-core.js";
import type { UINode, UIPlan } from "../ir/ir-types.js";
import { project as projectAudience } from "../engine/project.js";
import { renderHtml } from "../renderer/render-html.js";
import {
  createAppIslandsRendererPlugin,
  createSiteRendererPlugin,
} from "../renderer/renderer.js";
import {
  createRendererRegistry,
  type LowerResult,
  type RendererRegistry,
} from "./renderer-plugin.js";
import {
  OutputModeSchema,
  AppSubModeSchema,
  type AppSubMode,
  type OutputMode,
} from "./output-mode.js";

/** A projected response (structurally the runtime's `Projection`): a byte stream + content type. */
export interface KitProjection {
  body: ReadableStream<Uint8Array>;
  contentType: string;
}

/**
 * A runtime-compatible RenderEngine with output-mode lowering (structurally the runtime's
 * `RenderEngine`). `project` is the audience-only floor; `lower` adds the mode-aware path.
 */
export interface OutputModeRenderEngine {
  readonly kitVersion: string;
  project(plan: { ir: unknown }, audience: string): KitProjection;
  lower(
    plan: { ir: unknown },
    audience: string,
    mode: string,
    subMode?: string,
  ): KitProjection | Promise<KitProjection | undefined> | undefined;
}

/**
 * A WARN-ON-FALLBACK reason: the runtime resolved a kit {@link OutputMode} (so the author DID ask for
 * `site`/`app`/`mobile`), but the registry has NO renderer for that (mode, subMode) — so `lower`
 * declines and the project stage safely falls back to the inert `project` lowering (FR-014, Q1). This
 * is the HONEST signal the prereq adds: instead of silently degrading `app:rsc`/`mobile` to inert HTML,
 * the engine names the unshipped target so an author/operator sees it (the warning is emitted via the
 * injected {@link OutputModeRenderEngineOptions.onUnshippedMode} seam; the serve path NEVER throws).
 */
export interface UnshippedModeWarning {
  /** The resolved kit output mode the author asked for (`site` | `app` | `mobile`). */
  readonly mode: OutputMode;
  /** The resolved sub-mode, when present (`islands` | `rsc`). */
  readonly subMode?: AppSubMode;
  /** The request audience the lowering was attempted for (only HTML audiences reach the registry). */
  readonly audience: string;
}

/** Options for {@link createOutputModeRenderEngine}. */
export interface OutputModeRenderEngineOptions {
  /** The kit version this engine projects against — the runtime's cache-key field (§10). */
  kitVersion: string;
  /** Catalog coordinates stamped onto the bridged UIPlan (the core IR → kit IR bridge). */
  catalogId: string;
  catalogVersion: string;
  /**
   * The renderer registry to resolve modes against. Defaults to {@link createDefaultRendererRegistry}
   * (the `site` + `app(islands)` plugins the kit ships). Inject a custom registry to add `app:rsc` /
   * `mobile` renderers as those targets harden (FR-014) without changing this adapter.
   */
  registry?: RendererRegistry;
  /**
   * WARN-ON-FALLBACK seam (FR-014, Q1 — honesty): called ONCE per request whenever a resolved kit
   * output mode has no registered renderer and `lower` therefore declines (the project stage then
   * falls back to the inert `project` lowering). OPTIONAL + side-effect-only — it changes NO lowering
   * behaviour (determinism preserved, NFR-001) and MUST NOT throw; omit it for the prior SILENT
   * fallback. The plugin wires this to the kernel/log seam so `output: app:rsc` / `mobile` without a
   * renderer is an explicit, visible degradation rather than a quiet one.
   */
  onUnshippedMode?(warning: UnshippedModeWarning): void;
}

/**
 * Build the kit's DEFAULT renderer registry: the `site` plugin (inert HTML, zero islands) + the
 * `app(islands)` plugin (inert HTML + island hook points). These are the targets the kit ships
 * first-class today; a sibling plugin registers `app:rsc` / `mobile` against the SAME registry as
 * each hardens (FR-009/FR-014), and {@link RendererRegistry.rendererMaturity} surfaces each target's
 * author-visible maturity (FR-013).
 */
export function createDefaultRendererRegistry(): RendererRegistry {
  const registry = createRendererRegistry();
  registry.register(createSiteRendererPlugin());
  registry.register(createAppIslandsRendererPlugin());
  return registry;
}

/** Narrow an arbitrary string to a kit {@link OutputMode}, or `undefined` if it is not a kit mode. */
function asOutputMode(mode: string): OutputMode | undefined {
  const parsed = OutputModeSchema.safeParse(mode);
  return parsed.success ? parsed.data : undefined;
}

/** Narrow an arbitrary sub-mode string to a kit {@link AppSubMode}, or `undefined`. */
function asAppSubMode(subMode: string | undefined): AppSubMode | undefined {
  if (subMode === undefined) return undefined;
  const parsed = AppSubModeSchema.safeParse(subMode);
  return parsed.success ? parsed.data : undefined;
}

/** The content type for an audience (HTML for human/crawler/site; JSON/MD for the agent surfaces). */
function contentTypeFor(audience: string): string {
  if (audience === "agent-json") return "application/json; charset=utf-8";
  if (audience === "agent-md" || audience === "agent-markdown") return "text/markdown; charset=utf-8";
  return "text/html; charset=utf-8";
}

/** Wrap a string body as a single-chunk byte stream (the runtime's `Projection.body`). */
function bodyStream(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

/** Bridge a runtime-style plan ({ ir: core PlanNode }) to the kit's UIPlan (catalog-stamped). */
function toUiPlan(plan: { ir: unknown }, catalogId: string, catalogVersion: string): UIPlan {
  const root: UINode = nodeFromCore(plan.ir as PlanNode);
  return { root, catalogId, catalogVersion };
}

/**
 * The audience the registry HTML lowering targets. The renderer plugins emit indexable HTML, which is
 * the right surface for `human-html`, `crawler`, and the `site`/`app` modes. For the agent surfaces
 * (`agent-json`/`agent-md`/`agent-markdown`) the mode does not change the machine projection — those
 * fall back to the audience projection so the agent still reads JSON/Markdown of the SAME plan.
 */
function isHtmlAudience(audience: string): boolean {
  return audience === "human-html" || audience === "crawler";
}

/**
 * Lower a bridged UIPlan for a resolved (mode, subMode) through the registry. Returns the renderer's
 * {@link LowerResult} (`html` + the structured `islands` the mode hydrates) or `undefined` when no
 * renderer is registered for the mode (the Q1 unshipped-target fallback). The site plugin returns an
 * EMPTY `islands` list (zero hydration, FR-004); the app plugin returns one ref per marked node.
 *
 * The renderer contract is `lower(input): LowerResult | Promise<LowerResult>` — a SYNC renderer (the
 * kit's built-in `site`/`app` plugins) returns the result directly, an ASYNC renderer (the opt-in
 * `@ever-zero/render-react` / `@ever-zero/render-mobile` targets, which lazily load React / delegate) returns a
 * Promise. This helper PRESERVES that union so the engine can serve both: a sync result stays sync
 * (byte-identical to the prior path), an async result is awaited by the caller. A registered-but-
 * unshipped mode still returns `undefined` synchronously (no renderer to invoke).
 */
export function lowerWithRegistry(
  registry: RendererRegistry,
  uiPlan: UIPlan,
  mode: OutputMode,
  subMode?: AppSubMode,
): LowerResult | Promise<LowerResult> | undefined {
  const renderer = registry.lookup(mode, subMode);
  if (!renderer) return undefined; // unshipped target → caller falls back (Q1, FR-014).
  return renderer.lower({ plan: uiPlan, route: routeFor(uiPlan, mode, subMode) });
}

/** Type guard: is this value a thenable (an async renderer's pending {@link LowerResult})? */
function isThenable<T>(value: T | Promise<T>): value is Promise<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/**
 * The island hook attributes the inert HTML carries on a marked node (declarative carriage, NFR-006).
 * For a `site` lowering (zero islands, FR-004) the served body is made GENUINELY static by removing
 * these — so the author's `output: site` honestly ships HTML with no hydration hooks at all, while
 * `output: app` keeps them for the islands runtime to attach to. The body→mode difference is the
 * FR-010 payoff the runtime serves (a `site` body has no `data-ever-island`; an `app` body does).
 */
const ISLAND_HOOK_ATTRS = /\s+data-ever-(?:island|hydrate|action)(?:="[^"]*")?/g;

/** Strip the island hook attributes so a `site` body is genuinely static (zero hydration, FR-004). */
function toStaticHtml(html: string): string {
  return html.replace(ISLAND_HOOK_ATTRS, "");
}

/** A minimal ResolvedRoute the registry plugins read (only the mode fields are load-bearing here). */
function routeFor(uiPlan: UIPlan, mode: OutputMode, subMode?: AppSubMode) {
  return {
    url: "/",
    globalMode: mode,
    effectiveMode: mode,
    ...(subMode ? { subMode } : {}),
  };
}

/**
 * Construct a runtime-compatible RenderEngine whose `lower` drives the author's output mode through
 * the kit's renderer registry (FR-010). Bind this under the runtime's `render` provider so the
 * `output:` setting actually selects the lowering target at serve time; pass the SAME instance the
 * runtime's `config.output` wiring expects.
 */
export function createOutputModeRenderEngine(
  options: OutputModeRenderEngineOptions,
): OutputModeRenderEngine {
  const { kitVersion, catalogId, catalogVersion } = options;
  const registry = options.registry ?? createDefaultRendererRegistry();

  return {
    kitVersion,
    project(plan: { ir: unknown }, audience: string): KitProjection {
      const uiPlan = toUiPlan(plan, catalogId, catalogVersion);
      const body = isHtmlAudience(audience)
        ? renderHtml(uiPlan).html
        : projectAudience(uiPlan, normalizeAudience(audience)).body;
      return { body: bodyStream(body), contentType: contentTypeFor(audience) };
    },
    lower(
      plan: { ir: unknown },
      audience: string,
      mode: string,
      subMode?: string,
    ): KitProjection | Promise<KitProjection | undefined> | undefined {
      const kitMode = asOutputMode(mode);
      if (!kitMode) return undefined; // not a kit mode → runtime falls back to project (Q1).
      // Agent surfaces are mode-agnostic: lower the machine projection of the SAME plan.
      if (!isHtmlAudience(audience)) {
        const uiPlan = toUiPlan(plan, catalogId, catalogVersion);
        const body = projectAudience(uiPlan, normalizeAudience(audience)).body;
        return { body: bodyStream(body), contentType: contentTypeFor(audience) };
      }
      const uiPlan = toUiPlan(plan, catalogId, catalogVersion);
      const appSubMode = asAppSubMode(subMode);

      // The author asked for this kit mode but no renderer shipped it → decline + warn (FR-014, Q1).
      // Side-effect-only + GUARDED so even a throwing sink never breaks the request (NFR-001).
      const declineWithWarning = (): undefined => {
        if (options.onUnshippedMode) {
          try {
            options.onUnshippedMode({
              mode: kitMode,
              ...(appSubMode ? { subMode: appSubMode } : {}),
              audience,
            });
          } catch {
            // A misbehaving log sink must never escalate into a serve-time failure.
          }
        }
        return undefined; // unshipped → runtime falls back.
      };

      // Finalize a resolved LowerResult into the served projection (the FR-010 body→mode payoff). A
      // zero-island lowering (`site`, FR-004) ships GENUINELY static HTML — strip the declarative hook
      // attributes; a lowering that hydrates islands (`app`/`app:rsc`) keeps them for the islands
      // runtime to attach to. A renderer that returned no html (or none at all) declines + warns.
      const finalize = (result: LowerResult | undefined): KitProjection | undefined => {
        if (!result || result.html === undefined) return declineWithWarning();
        const hydratesIslands = (result.islands?.length ?? 0) > 0;
        const html = hydratesIslands ? result.html : toStaticHtml(result.html);
        return { body: bodyStream(html), contentType: contentTypeFor(audience) };
      };

      // The renderer's `lower` may be SYNC (the kit's built-in site/app plugins → byte-identical to the
      // prior path) or ASYNC (the opt-in @ever-zero/render-react / @ever-zero/render-mobile targets, which lazily
      // load React / delegate). Preserve the union: serve a sync result synchronously, AWAIT an async
      // one (the runtime's project stage awaits `lower`, so a Promise return is honored end-to-end).
      const lowered = lowerWithRegistry(registry, uiPlan, kitMode, appSubMode);
      if (lowered === undefined) return declineWithWarning(); // no renderer registered at all.
      if (isThenable(lowered)) {
        return lowered.then(finalize, () => declineWithWarning());
      }
      return finalize(lowered);
    },
  };
}

/** Map a runtime audience to the kit's projection audience (the kit uses "agent-markdown"). */
function normalizeAudience(audience: string): "human-html" | "agent-json" | "agent-markdown" {
  if (audience === "agent-json") return "agent-json";
  if (audience === "agent-md" || audience === "agent-markdown") return "agent-markdown";
  return "human-html";
}
