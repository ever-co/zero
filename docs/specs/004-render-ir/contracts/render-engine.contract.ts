/**
 * Contract: RenderEngineRef + RendererRef provider sockets for feature 004-render-ir.
 *
 * Layer 1 (RenderEngine) owns the catalog + JSON IR + streaming/validation/projection.
 * Layer 2 (Renderer) lowers the one IR to a hydration target.
 * The two are SEPARATE swappable providers so the same plan can be lowered to a
 * different framework without touching the core (spec FR-007, FR-008, FR-015; §72.4).
 *
 * Traceability: §58 (defineCatalog / catalog.prompt / streamable JSON IR),
 * §60 (streaming heal), §61 (output modes), §72.4 (RenderEngineRef / RendererRef tokens),
 * §75.2 (engine lowers IR to audience surface), Appendix L.3 Table 36 (Solid default).
 *
 * NOTE: shapes are the Ever Zero-side contract. The concrete json-render types live behind
 * `adapter/json-render-adapter.ts` and are pinned (Appendix L.5; FR-017, NFR-008).
 *
 * ---------------------------------------------------------------------------
 * IMPLEMENTATION ALIGNMENT (as shipped — additive; the sketch below is unchanged for history)
 * ---------------------------------------------------------------------------
 * The shipped feature lives entirely in `@ever-zero/kit-html` (`packages/plugins/kit-html`), with BOTH
 * layers in one package (Layer 1 under src/catalog,src/ir,src/engine,src/projection; Layer 2 under
 * src/renderer,src/output-mode). Concrete drift vs. this sketch (all additive — nothing removed):
 *
 *   • No `json-render` dependency. The IR is hand-rolled json-render-STYLE TypeScript, so there is
 *     NO `adapter/json-render-adapter.ts` wrap point and NO pinned upstream version. FR-017's
 *     single-insulation-boundary intent is met by the kit's own exported types instead (FR-024).
 *
 *   • Foundation tokens. `@ever-zero/plugin` exports only `RenderEngineRef` (provider socket) and
 *     `RenderKitPoint` (extension point). The kit binds Layer 1 under `RenderEngineRef` via
 *     `asCoreRenderEngine(catalog)` and announces `{ name: 'kit-html' }` on `RenderKitPoint`. The
 *     `RendererRef`/`A2UIInteropRef` tokens below are CONCEPTUAL markers; the Layer-2 renderer is
 *     exported as the plain factory `createRenderer()` (its `token: 'RendererRef'` is an in-object
 *     label, not a registered foundation token). See FR-026.
 *
 *   • Engine signatures. The shipped engine binds ONE catalog at construction
 *     (`createRenderEngine(catalog)`), so its methods drop the per-call `catalog` arg:
 *       validate(plan)            (+ async `validateAsync(plan)`)
 *       stream(chunks)            // catalog captured at construction
 *       repairOrFallback(plan)
 *       project(plan, audience)
 *     `validate` adds a third reject reason `'structural'` and an optional `detail` string.
 *
 *   • Renderer signature. `lower(plan, mode, kit?, options?)` — `options` is an optional
 *     `RenderHtmlOptions` (href/text prop vocabulary + max-depth), NOT a `{ placement }` bag.
 *     The renderer is PLACEMENT-AGNOSTIC (see the v2 note at the bottom of this file).
 *
 *   • A2UI translator (`A2UITranslator`/`A2UIInteropRef`) is DEFERRED — not yet implemented (FR-014
 *     note). The constraint holds negatively: A2UI is absent from the core.
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';

/* ------------------------------------------------------------------ Catalog / IR */

export interface ComponentDef {
  name: string;
  props: StandardSchemaV1; // Zod via Standard Schema (Appendix L.3 Table 36)
  interactive?: boolean;
  slots?: string[];
}

export interface ActionDef {
  name: string;
  input: StandardSchemaV1;
}

export interface Catalog {
  id: string;
  version: string;
  components: Record<string, ComponentDef>;
  actions: Record<string, ActionDef>;
  /** Derives the generation guardrail (FR-002, NFR-001). */
  prompt(): GenerationGuardrail;
}

export interface GenerationGuardrail {
  /** Enumerates exactly the permitted components and typed props — nothing outside the catalog. */
  text: string;
  catalogVersion: string;
}

export interface InteractivityMark {
  kind: 'signal' | 'event' | 'state';
  action?: string; // references an ActionDef.name when kind === 'event'
}

export interface DataBinding {
  prop: string;
  source: string; // reference into grounded data — not a raw model assertion
}

export interface UINode {
  component: string; // MUST be a Catalog component name (FR-004)
  props: Record<string, unknown>;
  children?: UINode[];
  interactivity?: InteractivityMark[]; // only marked nodes hydrate (FR-011)
  bindings?: DataBinding[];
  _partial?: boolean; // streaming incompleteness (FR-006)
}

export interface UIPlan {
  root: UINode;
  catalogId: string;
  catalogVersion: string;
  /** Determinism key: fixed (intent, dataVersion, seed) => reproducible output (NFR-001). */
  meta?: { intent?: string; dataVersion?: string; seed?: string };
}

/* ------------------------------------------------------------------ catalog authoring */

/** defineCatalog wrapper over json-render (§58). The ONE place a catalog is declared. */
export declare function defineCatalog(spec: {
  id: string;
  version: string;
  components: Record<string, ComponentDef>;
  actions?: Record<string, ActionDef>;
}): Catalog;

/* ------------------------------------------------------------------ validation result */

export type ValidationResult =
  | { ok: true; plan: UIPlan }
  | { ok: false; reason: 'off-catalog' | 'prop-invalid' | 'structural'; node?: UINode };

/* ------------------------------------------------------------------ RenderEngineRef */

export type Audience = 'human-html' | 'agent-json' | 'agent-markdown';
export type OutputMode = 'site' | 'app' | 'mobile';

/**
 * RenderEngineRef — Layer 1 provider (token: "RenderEngineRef"; default impl: json-render).
 * Swappable for a future native IR or an A2UI-first engine without touching the core (FR-015).
 */
export interface RenderEngine {
  readonly token: 'RenderEngineRef';

  /** Validate an IR plan against its catalog; off-catalog nodes MUST be rejected (FR-004). */
  validate(plan: UIPlan, catalog: Catalog): ValidationResult;

  /**
   * Incrementally parse a streaming plan (JSON-Patch style), tolerating incompleteness,
   * so half-arrived nodes render their known fields rather than blocking (FR-006, §60).
   * Yields progressively more complete UIPlan snapshots.
   */
  stream(chunks: AsyncIterable<unknown>, catalog: Catalog): AsyncIterable<UIPlan>;

  /**
   * Repair an invalid plan, or fall back to a safe hand-written kit template so a broken
   * render is never delivered (FR-005). Granularity is [NEEDS CLARIFICATION] (see research.md).
   */
  repairOrFallback(plan: UIPlan, catalog: Catalog): UIPlan;

  /** Project ONE validated plan to an audience surface without re-planning (FR-012, NFR-002). */
  project(plan: UIPlan, audience: Audience): { audience: Audience; body: string };
}

/* ------------------------------------------------------------------ RendererRef */

/**
 * RendererRef — Layer 2 provider (token: "RendererRef").
 * Default impl: kit-html (inert HTML + Solid signal islands, no iframes — FR-009, NFR-005).
 * Also: kit-solid, kit-react, kit-lit, design-system kits (§72.4).
 * Choosing a renderer MUST NOT require changing the catalog, the IR, or routes (FR-008).
 */
export interface Renderer {
  readonly token: 'RendererRef';
  /** Stable name selected by token in ever.yml: 'kit-html' | 'kit-solid' | 'kit-react' | 'kit-lit'. */
  readonly name: string;

  /** Lower the one plan to the configured output mode; static page and SPA are hydration levels (FR-011, FR-013). */
  lower(plan: UIPlan, mode: OutputMode, kit?: KitAssets): { html: string; hydrate: string[] };

  /**
   * Whether this renderer can lower a given catalog component.
   * Renderer-portability vs per-renderer fallback is [NEEDS CLARIFICATION] (see research.md).
   */
  supports(component: string): boolean;
}

export interface KitAssets {
  theme?: Record<string, unknown>; // theme.json (FR-016, §58.1)
  styles?: string[]; // styles.css + component-scoped *.css
  effects?: string[]; // effects.js — runs sandboxed, no ambient authority
  snippets?: Record<string, string>;
}

/* ------------------------------------------------------------------ A2UI interop (boundary only) */

/**
 * A2UI translator — interop boundary ONLY (FR-014, NFR-003). Lives in a separate plugin.
 * It is NOT a RenderEngineRef and MUST NOT become the core IR (§58; Appendix L.3 Table 36).
 */
export interface A2UITranslator {
  readonly token: 'A2UIInteropRef';
  toA2UI(plan: UIPlan): unknown; // A2UI v0.9 wire payload (pinned, boundary-only — Appendix L.5)
}

/* ============================================================================
 * v2 — Execution placement (spec 026) + MCP-Apps `ui://` projection (spec 025)
 * As shipped (additive). The earlier plan/tasks T051 proposed widening `lower(...)` with a
 * `{ placement }` bag and adding `'agent-mcp-apps'` to the `Audience` union; the implementation
 * instead realized BOTH as separate seams (which is stronger for placement and keeps `Audience`
 * exhaustive). Recorded here so the contract matches `@ever-zero/kit-html`'s real surface.
 * ========================================================================== */

/**
 * Execution placement — WHERE a cleared lowering runs (spec 026). The names map 1:1 to the spec
 * vocabulary: 'server-edge'≡server/edge (default), 'server-sandbox'≡vercel-sandbox,
 * 'client'≡governed-client. Shipped in `src/policy/placement.ts` as `ExecutionPlacement`.
 */
export type ExecutionPlacement = 'server-edge' | 'server-sandbox' | 'client';

/** The concrete client boundary when placement === 'client' (NEVER an iframe — FR-022/NFR-005). */
export type ClientBoundary = 'worker' | 'worker-quickjs' | 'worker-ses';

/**
 * The placement DECIDER (not a `lower(...)` arg): the gate decides placement over a gate-cleared
 * value; the renderer is placement-agnostic and emits the same artifact regardless (FR-018–FR-020,
 * NFR-010). Full shape — profile/caps/request/decision/events — lives in spec 026's contract and in
 * `src/policy/placement.ts` (`createPlacementDecider()`); summarized here for the 004 seam only.
 */
export interface PlacementDeciderRef {
  /** Decide WHERE cleared output runs. Default 'server-edge'; 'client' is opt-in + default-deny. */
  decide(clearedOutput: unknown, profile: unknown, caps: unknown, req: unknown): {
    placement: ExecutionPlacement;
    boundary?: ClientBoundary;
  };
}

/**
 * The MCP-Apps host projection — the FOURTH lowering of one plan (spec 025), shipped as the
 * dedicated seam `projectMcpApp(input)` in `src/projection/mcp-apps.ts` (NOT a fourth `Audience`).
 * It reuses the human-path inert HTML body (no re-planning, same catalog), emits
 * `text/html;profile=mcp-app`, derives a restrictive fail-closed `_meta.ui.csp`, and emits no
 * `<iframe>` (FR-021–FR-023, FR-025). The SEP-1865 registration is `@ever-zero/proto-mcp-apps`.
 */
export interface McpAppsProjectionSeam {
  projectMcpApp(input: {
    plan: UIPlan;
    grounding: unknown; // GroundingContext (sources/origins + declared permissions) — see src/projection/mcp-apps.ts
    kit?: KitAssets;
    seed: string;
  }): {
    uri: `ui://${string}`;
    mimeType: 'text/html;profile=mcp-app';
    text?: string;
    blob?: string;
    _meta: { ui: unknown }; // UiMeta: derived CSP allow-lists + least-authority permissions
  };
}
