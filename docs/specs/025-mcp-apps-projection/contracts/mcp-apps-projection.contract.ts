/**
 * Contract: @ever-zero/proto-mcp-apps — the MCP Apps (SEP-1865) agent projection.
 *
 * Feature 025-mcp-apps-projection. Authoritative TS shape of the FOURTH projection of an Ever Zero UI
 * plan: lowering the SAME plan (§3, §58) to an MCP Apps `ui://` resource
 * (`text/html;profile=mcp-app`) for agent hosts (Claude, ChatGPT, Goose), deriving `_meta.ui`
 * CSP/permissions from grounded data, and wiring tools via `_meta.ui.resourceUri` + `visibility`.
 *
 * Grounded in: §36 ("The MCP-Apps projection" + Table 18), §9.4 (the *Scope* paragraph),
 * §4 (trust model), §72 (proto-mcp-apps → ProtocolPoint), Appendix item 7 (SEP-1865), and the
 * The design on
 * `@modelcontextprotocol/ext-apps` (FR-013).
 *
 * The no-iframe rule (Constitution Principle 6 / §9.4) governs the HUMAN projection only. This
 * projection emits an inert bundle that a FOREIGN host frames in its own sandbox; Ever Zero adds NO
 * iframe to any surface it controls (FR-015, NFR-001).
 *
 * This file is the design contract; the implementation lives in
 * packages/plugins/proto-mcp-apps/src. Plan/grounding/kit/render types are owned by @ever-zero/core.
 */

// ---------------------------------------------------------------------------
// SEP-1865 constants (research brief; §36)
// ---------------------------------------------------------------------------

/** The MVP mime profile for an MCP App resource. MUST be exactly this string (FR-002). */
export const MCP_APP_MIME = 'text/html;profile=mcp-app' as const;
export type McpAppMime = typeof MCP_APP_MIME;

/** The required resource URI scheme (FR-002). */
export type UiUri = `ui://${string}`;

// ---------------------------------------------------------------------------
// Projection input — the SAME plan the other three projections consume (FR-001, Principle 7)
// ---------------------------------------------------------------------------

export interface McpAppsProjectionInput {
  /** The typed UI plan that also lowers to human HTML / JSON-MCP / Markdown (§3, §58). */
  plan: UIPlan;
  /** What the plan was grounded against — the data sources/versions + origins it reads (§5, §27). */
  grounding: GroundingContext;
  /** The render kit the projection REUSES to emit the inert bundle (§58; §36 "reuses the render kit"). */
  kit: RenderKit;
  /** Deterministic seed; with intent + data-version + kit it keys the cached static bundle (FR-012). */
  seed: string;
}

// ---------------------------------------------------------------------------
// The emitted resource (FR-002, FR-003)
// ---------------------------------------------------------------------------

/** A self-contained, inert MCP Apps `ui://` resource (SEP-1865). */
export interface UiResource {
  /** MUST start with `ui://` (FR-002). */
  uri: UiUri;
  /** MUST equal `text/html;profile=mcp-app` (FR-002). */
  mimeType: McpAppMime;
  /** Inline HTML — exactly one of text|blob is present. */
  text?: string;
  /** Base64 HTML — exactly one of text|blob is present. */
  blob?: string;
  /** The MCP-Apps metadata block (FR-004). */
  _meta: { ui: UiMeta };
}

// ---------------------------------------------------------------------------
// _meta.ui — derived from grounded data, restrictive by default (FR-004–FR-006, NFR-003)
// ---------------------------------------------------------------------------

export interface UiMeta {
  /** CSP allow-lists derived from the grounded data the component reads (FR-005, NFR-003). */
  csp: CspAllowLists;
  /** Device capabilities — EMPTY unless the component declares a need (FR-006). */
  permissions: Permission[];
  /** Optional border/display preferences (FR-004). */
  display?: { border?: boolean; preferredSize?: { w?: number; h?: number } };
}

export type Permission = 'camera' | 'microphone' | 'geolocation' | 'clipboard-write';

/**
 * The four CSP axes the host maps to directives (research brief):
 *   connectDomains  -> connect-src
 *   resourceDomains -> img/script/style/font/media-src
 *   frameDomains    -> frame-src
 *   baseUriDomains  -> base-uri
 * Each derived from, and never wider than, the grounded sources; un-needed axes default empty
 * (restrictive). No axis may be `*` (NFR-003).
 */
export interface CspAllowLists {
  connectDomains: string[];
  resourceDomains: string[];
  frameDomains: string[];
  baseUriDomains: string[];
}

// ---------------------------------------------------------------------------
// Tool <-> UI wiring + visibility policy (FR-007, FR-008)
// ---------------------------------------------------------------------------

/** default ["model","app"]; a tool lacking "app" is NOT callable from the app surface. */
export type Visibility = ['model'] | ['app'] | ['model', 'app'];

/**
 * Emitted onto a tool as `_meta.ui = { resourceUri, visibility }`.
 * The deprecated `_meta["ui/resourceUri"]` form MUST NEVER be emitted (FR-007).
 */
export interface ToolUiWiring {
  resourceUri: UiUri;
  visibility: Visibility;
}

export interface ToolNature {
  /** TRUE if calling the tool mutates state (§36 "mutating tools require 'app' plus host approval"). */
  mutates: boolean;
  /** TRUE if the author marks the tool model-only (excluded from the app surface). */
  modelOnly?: boolean;
}

export interface VisibilityDecision {
  visibility: Visibility;
  /** TRUE when the host MUST require explicit approval for a UI-initiated call (FR-008). */
  requiresHostApproval: boolean;
}

/**
 * The deterministic visibility policy (FR-008, §36):
 *   modelOnly         -> { ["model"],        approval: false }   // not app-callable
 *   read  (mutates=0) -> { ["model","app"],  approval: false }
 *   mutate(mutates=1) -> { ["model","app"],  approval: true  }   // "app" gated by host approval
 */
export type VisibilityPolicy = (nature: ToolNature) => VisibilityDecision;

// ---------------------------------------------------------------------------
// The projection surface + the ProtocolPoint contribution (FR-009, FR-010, §72)
// ---------------------------------------------------------------------------

export interface McpAppsSurface {
  /**
   * Project a route's plan to a `ui://` resource — the FOURTH lowering of one plan (FR-001).
   * Deterministic for a fixed (intent, data-version, kit, seed); cacheable on the human-HTML keys
   * (FR-012, NFR-002). MUST emit NO iframe into any Ever Zero-controlled surface (FR-015, NFR-001).
   */
  project(input: McpAppsProjectionInput): UiResource;

  /** Wire the schema's tools to a projected resource: resourceUri (current form) + visibility (FR-007, FR-008). */
  wireTools(resource: UiResource, tools: readonly Tool[]): ToolUiWiring[];

  /**
   * Route an app-initiated tools/call (over the live `ui/*` bridge) through Ever Zero's NORMAL
   * grounding/provenance/permission stack — the same path a human/MCP request takes. Host approval
   * is ADDITIVE, not a replacement (FR-011, FR-014, §4, §27/§31).
   * [NEEDS CLARIFICATION: whether Ever Zero adds its own confirmation beyond host approval — D8.]
   */
  handleAppCall(call: AppToolCall): Promise<ToolResult>;
}

/** The kernel ProtocolPoint contribution (accumulates beside @ever-zero/proto-mcp/@ever-zero/proto-rest/@ever-zero/llms-txt — §72). */
export interface McpAppsContribution {
  /** stable surface id (Principle 8 — selectable by token in ever.yml). */
  id: 'mcp-apps';
  /** Build the surface from resolved deps; reuses the render kit + projector relay (§58, §75.3). */
  build(deps: SurfaceDeps): McpAppsSurface;
}

/**
 * The single projection function the contribution wraps. Deterministic; built on the render kit;
 * emits no iframe into Ever Zero-controlled output (FR-001, FR-003, FR-012, FR-015).
 *
 * IMPLEMENTED: the shipped signature is `projectMcpApp(input, options?: ProjectOptions)` (see the
 * additive `projectMcpAppWithOptions` below). Calling it with `input` alone reproduces this contract
 * exactly (default delivery `text`, no display prefs) — the second arg is additive (FR-017).
 */
export declare function projectMcpApp(input: McpAppsProjectionInput): UiResource;

// ---------------------------------------------------------------------------
// Ambient types owned by @ever-zero/core / @ever-zero/proto-mcp (placeholders for the contract only)
// ---------------------------------------------------------------------------

export interface UIPlan {} // 004-render-ir — the typed plan all projections lower from
export interface RenderKit {} // 019-ui-plugin / §58 — the kit the projection reuses
export interface GroundingContext {
  /** Concrete origins the component reads, by axis — the source of the CSP allow-lists (FR-005). */
  sources: { connect: string[]; resource: string[]; frame: string[]; baseUri: string[] };
  /** Capability needs the component declared — the source of _meta.ui.permissions (FR-006). */
  declaredPermissions: Permission[];
  /** Data-version/intent for the deterministic cache key (FR-012). */
  dataVersion: string;
  intent: string;
}
export interface SurfaceDeps {
  kit: RenderKit;
  /** the projector relay (§75.3) Ever Zero already uses to lower a plan per format. */
  project: (input: McpAppsProjectionInput) => UiResource;
  /** Ever Zero's grounding/permission stack — app callbacks route through it (FR-011). */
  policy: { run(call: AppToolCall): Promise<ToolResult> };
}
export interface Tool {
  name: string;
  nature: ToolNature;
}
export interface AppToolCall {
  tool: string;
  args: unknown;
  /** TRUE if the host already obtained explicit user approval (additive to Ever Zero's gate — FR-011). */
  hostApproved: boolean;
}
export interface ToolResult {}

// ---------------------------------------------------------------------------
// IMPLEMENTED additive seams (FR-017…FR-026) — these EXTEND the contract above to match the shipped
// packages/plugins/proto-mcp-apps. They are additive: nothing above is renumbered or removed.
// ---------------------------------------------------------------------------

/** Optional projection options the shipped `projectMcpApp(input, options?)` accepts (FR-017, FR-004). */
export interface ProjectOptions {
  /** Delivery mode for the bundle — exactly one of text|blob is emitted (FR-002, FR-017). */
  delivery?: 'text' | 'blob';
  /** Spec-permitted border/display prefs; attached to `_meta.ui.display` only when non-empty (FR-004). */
  display?: { border?: boolean; preferredSize?: { w?: number; h?: number } };
}

/**
 * The shipped projection entry. `options` is additive and deterministic; omitting it reproduces the
 * single-arg contract above (default delivery `text`, no display). (FR-001, FR-002, FR-012, FR-015.)
 */
export declare function projectMcpAppWithOptions(
  input: McpAppsProjectionInput,
  options?: ProjectOptions,
): UiResource;

/** Declarative knobs the contribution forwards from `ever.yml` / `ever.schema.json` (FR-017, FR-024, NFR-009). */
export interface ContributionOptions {
  delivery?: 'text' | 'blob'; // default 'text'
  mutationApproval?: 'host' | 'host+ever'; // default the stricter 'host+ever'
  // ever.schema.json also carries: externalUrl (default false), failClosedCsp ('deny'|'json-fallback', default 'deny')
}

/** The live `ui/*` bridge adapter over `@modelcontextprotocol/ext-apps`, loaded lazily (FR-025). */
export interface ExtApp {
  connect(): Promise<void>;
  onToolInput?(handler: (input: unknown) => void): void;
  autoResize?(): void;
}
export interface AppBridgeOptions {
  onToolInput?: (input: unknown) => void;
  autoResize?: boolean;
}
export declare function connectAppBridge(options?: AppBridgeOptions): Promise<ExtApp>;
/** Marks the bridge surface as the SEP-1865 ext-apps one (never the legacy window.openai). */
export declare const BRIDGE_SURFACE: 'ext-apps';

/** The four fields keying the deterministic static bundle (the session bridge is excluded — FR-021, NFR-002). */
export interface BundleCacheKeyParts {
  readonly intent: string;
  readonly dataVersion: string;
  readonly kit: string;
  readonly seed: string;
}
export declare function cacheKeyParts(input: McpAppsProjectionInput): BundleCacheKeyParts;
export declare function bundleCacheKey(input: McpAppsProjectionInput): string;
/** Opt-in cross-projection consistency guard; throws when plan.meta disagrees with grounding (FR-022, NFR-004). */
export declare function assertCacheKeyConsistent(input: McpAppsProjectionInput): void;

/** App-callability predicate used by the callback boundary (FR-023). */
export declare function isAppCallable(visibility: Visibility): boolean;
/** Self-containment predicate: no `<script src>` to a foreign origin (FR-003). */
export declare function isSelfContained(html: string): boolean;
/** No-iframe predicate/guard on Ever Zero-controlled surfaces (FR-015, NFR-001). */
export declare function containsIframe(html: string): boolean;
export declare function assertNoIframe(html: string, where?: string): void;
/** Belt-and-braces CSP wildcard guard (FR-020, NFR-003). */
export declare function assertNoWildcard(csp: CspAllowLists): void;

/** Stable surface id re-exported for tests/diagnostics (acceptance #7, FR-009). */
export declare const MCP_APPS_SURFACE_ID: 'mcp-apps';
