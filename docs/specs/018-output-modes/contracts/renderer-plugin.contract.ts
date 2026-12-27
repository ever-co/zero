/**
 * Contract: Renderer plugin surface for output-mode lowering.
 *
 * Feature: 018-output-modes
 * Traces to: §61 (Output modes, Table 32); §32/§48 (render-kit extension point);
 *            §72.4 (RendererRef is a PROVIDER token — one wins per mode/environment);
 *            Appendix L Table 36 (Solid default, kit-html, React+RSC, Capacitor).
 *
 * This is a CONTRACT sketch, not an implementation. The UI Plan / IR (json-render,
 * §58) is consumed as an opaque imported type — this feature does not define it.
 *
 * Constitution: §3 (deterministic lowering), §6 (no iframes, policy gate before
 * hydration), §8 (swappable behind RendererRef, no core change to add a target),
 * §11 (stable/crawlable/indexable HTML projection).
 *
 * AS-SHIPPED (2026-06): these contract shapes are realized inside `@ever-zero/kit-html` at
 * `src/output-mode/renderer-plugin.ts` (RendererPlugin/RendererRegistry/LowerInput/LowerResult/
 * IslandRef/NativeShellArtifact/ResolvedRoute + createRendererRegistry) and `src/renderer/renderer.ts`
 * (createSiteRendererPlugin/createAppIslandsRendererPlugin). There is NO foundation `RendererRef`
 * provider token — the foundation exports `RenderEngineRef` (provider) + `RenderKitPoint`
 * (extension point); the kit binds those and exports the renderer factories + registry as plain
 * functions. "RendererRef" below denotes the CONTRACT ROLE (one wins per (mode, subMode)),
 * realized by the registry's one-wins-per-key lookup. The consumed plan type is `UIPlan`
 * (capital "UI") from the kit's `ir/ir-types.ts`, not a `UiPlan` from a separate `@ever-zero/render`.
 *
 * AS-SHIPPED ALSO (FR-019, the day-0 fallback now REALIZED): separate from the per-mode RendererPlugin
 * surface below, the kit publishes a structural `RenderKit { id, version, renderInertHtml(plan) }`
 * lowering producer (`createRenderKit` in `src/kit/render-kit.ts`) plus the kit-owned day-0 inert-DATA
 * escape hatch `renderInertDataFallback` (selectable via `createRenderKit({ lowering: 'data-fallback' })`).
 * A REUSER of the kit (e.g. `@ever-zero/proto-mcp-apps`'s `emitBundle`) DELEGATES to this producer rather
 * than re-implementing a renderer (CON-001; §36). Both lowerings are inert, iframe-free, host-agnostic,
 * and byte-deterministic for a fixed plan. See data-model.md E8 and spec.md FR-019.
 */

// ── Consumed from the render layer (§58). Opaque here. ───────────────────────
// AS-SHIPPED: `import type { UIPlan } from '../ir/ir-types.js'` (inside @ever-zero/kit-html).
import type { UiPlan } from '@ever-zero/render';

// ── The author-facing output mode (§46 Listing 17; §61 Table 32) ─────────────
export type OutputMode = 'site' | 'app' | 'mobile';

/** Two `app` rows in Table 32: islands (Solid, default) vs. full/RSC (React). */
export type AppSubMode = 'islands' | 'rsc';

/** How interactive the lowered output is — the second axis (§61). */
export type HydrationLevel = 'none' | 'islands' | 'full';

/** Author-visible production-readiness (FR-013; §61 "Honest status (2026)"). */
export type MaturityStatus =
  | 'mvp'
  | 'pragmatic-first'
  | 'first-class'
  | 'experimental';

// ── Lowering I/O ─────────────────────────────────────────────────────────────

export interface ResolvedRoute {
  /** Stable, addressable, shareable, crawlable URL (FR-012, Constitution §11). */
  readonly url: string;
  readonly globalMode: OutputMode;
  readonly override?: OutputMode;
  /** = override ?? globalMode. Conflict rule: [NEEDS CLARIFICATION: Q3]. */
  readonly effectiveMode: OutputMode;
  readonly subMode?: AppSubMode;
}

export interface LowerInput {
  /** The ONE IR (FR-001). Identical across modes (FR-008); never re-authored (FR-007). */
  readonly plan: UiPlan;
  readonly route: ResolvedRoute;
}

/** A node the plan marked interactive, to hydrate under the policy gate (NFR-007). */
export interface IslandRef {
  readonly nodeId: string;
  /** Compiled by server-side Oxc (§61, §9.3) — never raw model code to the client. */
  readonly moduleId: string;
}

/** Capacitor native-shell handle for `mobile` (wrap the web build; §61). */
export interface NativeShellArtifact {
  readonly platform: 'ios' | 'android';
  readonly webBuildRef: string;
}

export interface LowerResult {
  /** Indexable HTML projection (FR-012, NFR-004). Present for site & app. */
  readonly html?: string;
  /** Empty for `site` (zero islands, FR-004). For `app`: only plan-marked nodes (NFR-006). */
  readonly islands?: readonly IslandRef[];
  /** Present for `mobile` (native shell wrap). */
  readonly shell?: NativeShellArtifact;
}

// ── The provider a renderer plugin fills (RendererRef, §72.4) ─────────────────

export interface RendererPlugin {
  /** The output mode this renderer serves. One provider wins per mode/environment. */
  readonly mode: OutputMode;
  /** Sub-mode for `app` only (islands default | rsc opt-in). */
  readonly subMode?: AppSubMode;
  /** Hydration this target produces. */
  readonly hydration: HydrationLevel;
  /** Author-visible maturity (FR-013). */
  readonly maturity: MaturityStatus;

  /**
   * Lower the one plan to this target.
   * MUST be deterministic for fixed input (NFR-001, Constitution §3).
   * MUST NOT ship ungated generated code to the client or use iframes (NFR-007, §6).
   */
  lower(input: LowerInput): LowerResult | Promise<LowerResult>;
}

// ── Registry surface (render-kit extension point, §32/§48) ───────────────────

export interface RendererRegistry {
  /** Register a renderer provider against the render-kit extension point. */
  register(plugin: RendererPlugin): void;
  /**
   * Resolve the renderer for an effective mode. Behavior when no provider is found,
   * or the matched provider is experimental/unshipped: [NEEDS CLARIFICATION: Q1].
   */
  lookup(mode: OutputMode, subMode?: AppSubMode): RendererPlugin | undefined;
}

/**
 * Example: kit-html registers `site`. (Mirrors Listing 18 provider shape, §47.)
 *
 *   import { RendererRef, definePlugin } from '@ever-zero/plugin';
 *   export default definePlugin({
 *     name: '@ever-zero/kit-html',
 *     provides: [{ ref: RendererRef, impl: kitHtmlRenderer }],
 *   });
 *
 * render-rsc-react, a native Expo/RN renderer, and a Wasm-island renderer (FR-014)
 * register through this SAME mechanism — no Ever Zero core change (FR-009, Constitution §8).
 *
 * AS-SHIPPED registration (no RendererRef token):
 *
 *   import { createRendererRegistry, createSiteRendererPlugin } from '@ever-zero/kit-html';
 *   const registry = createRendererRegistry();
 *   registry.register(createSiteRendererPlugin());     // keyed by mode (and mode:subMode)
 *   registry.lookup('site');                           // exact key, then bare-mode fallback (FR-016)
 *   registry.lookup('app', 'islands');                 // → the app/islands plugin
 *   registry.lookup('mobile');                         // → undefined today (mobile renderer unshipped)
 *
 * As shipped, `createSiteRendererPlugin()` (site, mvp) and `createAppIslandsRendererPlugin()`
 * (app/islands, mvp) are the only first-party RendererPlugins; app/rsc and mobile are seam-only.
 */
