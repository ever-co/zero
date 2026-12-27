/**
 * @ever-zero/proto-mcp-apps — the projection's domain types. Mirrors
 * docs/specs/025-mcp-apps-projection/contracts/mcp-apps-projection.contract.ts and data-model.md
 * EXACTLY so sibling packages line up on the shared contract (the `ui://` shape, the
 * `text/html;profile=mcp-app` constant, the placement enum, the `Visibility` tuple).
 *
 * The plan/grounding/kit/render types are conceptually owned by @ever-zero/core (004-render-ir /
 * 019-ui-plugin / §27 grounding). @ever-zero/core does not yet EXPORT the concrete `UIPlan`/`RenderKit`/
 * `GroundingContext` shapes, so — exactly as the contract file and sibling `@ever-zero/proto-mcp`'s
 * `ResponsePlan` do — they live here as structural seams the plugin reads through, stubbed in
 * tests. The plugin reads the plan/grounding/kit through these seams WITHOUT a vendor edge
 * (NFR-006, plan "Key dependencies": consume @ever-zero/core interface TYPES).
 *
 * TODO(M-core): replace the local `UIPlan` / `RenderKit` / `GroundingContext` / `Tool` with
 *   `import type { ... } from '@ever-zero/core'` once 004/019/§27 publish them into @ever-zero/core's
 *   exports. No call-site changes — only the source of the type moves (cf. proto-mcp/types.ts
 *   TODO(M4)). The kit-html `UIPlan` (packages/plugins/kit-html/src/ir/ir-types.ts) is the
 *   intended concrete shape; this structural placeholder is assignable from it.
 *
 * Traceability: §36 ("The MCP-Apps projection" + Table 18), §9.4 (*Scope*), §4 (trust model),
 * §72 (proto-mcp-apps → ProtocolPoint), Appendix item 7 (SEP-1865); research brief
 * The design FR-001..FR-016, NFR-001..NFR-007.
 */

// ---------------------------------------------------------------------------
// SEP-1865 constants (research brief; §36)
// ---------------------------------------------------------------------------

/** The MVP mime profile for an MCP App resource. MUST be exactly this string (FR-002). */
export const MCP_APP_MIME = 'text/html;profile=mcp-app' as const;
export type McpAppMime = typeof MCP_APP_MIME;

/** The required resource URI scheme (FR-002). */
export type UiUri = `ui://${string}`;

/** Stable surface id for the contribution — selectable by token in ever.yml (FR-009, §72). */
export const MCP_APPS_SURFACE_ID = 'mcp-apps' as const;
export type McpAppsSurfaceId = typeof MCP_APPS_SURFACE_ID;

// ---------------------------------------------------------------------------
// Upstream seams (owned by @ever-zero/core later — see file header TODO(M-core))
// ---------------------------------------------------------------------------

/** The typed UI plan that also lowers to human HTML / JSON-MCP / Markdown (§3, §58, 004-render-ir). */
export interface UIPlan {
  /** Catalog coordinates — the plan is catalog-validated upstream (004). */
  readonly catalogId?: string;
  readonly catalogVersion?: string;
  /** The determinism key: fixed (intent, dataVersion, seed) ⇒ reproducible bundle (NFR-002). */
  readonly meta?: {
    readonly intent?: string;
    readonly dataVersion?: string;
    readonly seed?: string;
    /**
     * OPTIONAL external URL this `ui://` resource references (governance). When present AND
     * the host is on the configured `externalUiHosts` allowlist, the server fetches the HTML from this
     * URL, sanitises it through the §58 inert gate, and emits the inert result. Off-allowlist (or
     * absent) ⇒ the first-party inline path is used (today's behaviour). Additive — a plan that omits
     * it is projected exactly as before.
     */
    readonly externalUrl?: string;
  };
  /** The root node of the typed component tree (structural; the renderer lowers it). */
  readonly root?: unknown;
}

/** The render kit the projection REUSES to emit the inert bundle (§58; §36 "reuses the render kit"). */
export interface RenderKit {
  /** Kit identifier (e.g. "kit-html") — part of the determinism key (FR-012). */
  readonly id?: string;
  readonly version?: string;
  /**
   * Lower a plan to inert HTML via the no-iframe stack (server-side execution, signal islands,
   * CSP + Trusted Types, Shadow-DOM encapsulation). Injected by the kernel/render-kit (§58);
   * stubbed in tests. The plugin REUSES this — it never re-implements a renderer (§36 Table 18).
   */
  readonly renderInertHtml?: (plan: UIPlan) => string;
}

/** A device capability an MCP App may request via `_meta.ui.permissions` (research brief; FR-006). */
export type Permission = 'camera' | 'microphone' | 'geolocation' | 'clipboard-write';

/**
 * What the plan was grounded against — the concrete origins the component reads, by CSP axis, plus
 * the capabilities it declared. The SOURCE of the derived `_meta.ui.csp` + `permissions`
 * (FR-005, FR-006, §5, §27). Matches the contract's `GroundingContext`.
 */
export interface GroundingContext {
  /** Concrete origins the component reads, by axis — the source of the CSP allow-lists (FR-005). */
  readonly sources: {
    /** -> connect-src : grounded data sources the app fetches/XHRs/WebSockets. */
    readonly connect: readonly string[];
    /** -> img/script/style/font/media-src : static resource origins the component loads. */
    readonly resource: readonly string[];
    /** -> frame-src : origins the app may itself frame (usually empty — restrictive default). */
    readonly frame: readonly string[];
    /** -> base-uri : permitted <base> origins (usually empty/self — restrictive default). */
    readonly baseUri: readonly string[];
  };
  /** Capability needs the component declared — the source of _meta.ui.permissions (FR-006). */
  readonly declaredPermissions: readonly Permission[];
  /** Data-version + intent for the deterministic cache key (FR-012). */
  readonly dataVersion: string;
  readonly intent: string;
}

/** A tool defined by a day-0 protocol surface (@ever-zero/mcp / 009) the plugin WIRES (defines none). */
export interface Tool {
  readonly name: string;
  readonly nature: ToolNature;
}

// ---------------------------------------------------------------------------
// The emitted resource (FR-002, FR-003)
// ---------------------------------------------------------------------------

/**
 * A self-contained, inert MCP Apps `ui://` resource (SEP-1865). Exactly ONE of `text`/`blob`
 * carries the HTML — `exactOptionalPropertyTypes` makes the optional-presence type-load-bearing.
 */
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
// Projection input + surface + the ProtocolPoint contribution (FR-001, FR-009, FR-010, §72)
// ---------------------------------------------------------------------------

/** The input to the FOURTH projection: the SAME plan + grounding + kit + seed (FR-001, FR-012). */
export interface McpAppsProjectionInput {
  /** The typed UI plan that also lowers to human HTML / JSON-MCP / Markdown (§3, §58). */
  plan: UIPlan;
  /** What the plan was grounded against — drives CSP + permission derivation (§5, §27). */
  grounding: GroundingContext;
  /** The render kit the projection REUSES to emit the inert bundle (§58). */
  kit: RenderKit;
  /** Deterministic seed; with intent + data-version + kit it keys the cached static bundle (FR-012). */
  seed: string;
}

/** An app-initiated `tools/call` arriving over the live `ui/*` bridge (FR-011). */
export interface AppToolCall {
  tool: string;
  args: unknown;
  /** TRUE if the host already obtained explicit user approval (additive to Ever Zero's gate — FR-011). */
  hostApproved: boolean;
  /**
   * TRUE if Ever Zero's OWN confirmation was obtained for this call (the second gate, FR-024). Distinct
   * from `hostApproved`: under `mutationApproval: 'host+ever'` a MUTATING call requires BOTH Ever Zero's
   * confirmation (this flag) AND routing through `policy.run`. OPTIONAL/additive — absent (or under
   * `mutationApproval: 'host'`) it is simply not required; it NEVER substitutes for `policy.run`.
   */
  everApproved?: boolean;
}

/** The result of routing an app call through Ever Zero's grounding/permission stack (structural). */
export interface ToolResult {
  readonly content?: readonly { readonly type: 'text'; readonly text: string }[];
  readonly isError?: boolean;
}

/** Ever Zero's grounding/permission stack — app callbacks route through it (FR-011, §27/§31). */
export interface PolicyRunner {
  run(call: AppToolCall): Promise<ToolResult>;
}

/**
 * The projector relay (§75.3) Ever Zero already uses to lower a plan per format. The MCP-Apps target is
 * the FOURTH lowering BEHIND this relay — never a duplicated planner (NFR-004, §3/§36).
 */
export type ProjectorRelay = (input: McpAppsProjectionInput) => UiResource;

/** Resolved deps the contribution builds the surface from (render kit + relay + policy stack). */
export interface SurfaceDeps {
  kit: RenderKit;
  /** the projector relay (§75.3) Ever Zero already uses to lower a plan per format. */
  project: ProjectorRelay;
  /** Ever Zero's grounding/permission stack — app callbacks route through it (FR-011). */
  policy: PolicyRunner;
}

/**
 * The outcome of {@link McpAppsSurface.projectOrFallback} (FR-020, D3). Either the projected `ui://`
 * resource, or a directive to fall back to the JSON/Markdown projection because a grounded origin was
 * unresolvable AND `failClosedCsp` is `json-fallback` — so NO `ui://` resource (and no permissive CSP)
 * is emitted. `reason` carries the fail-closed error that triggered the degrade (a structural `Error`
 * here to keep the types layer free of the `derive-csp` class import). Discriminated on `mode`.
 */
export type ProjectionOutcome =
  | { readonly mode: 'resource'; readonly resource: UiResource }
  | { readonly mode: 'json-fallback'; readonly reason: Error };

/** The built MCP-Apps surface: project a plan, wire tools, route app callbacks. */
export interface McpAppsSurface {
  /**
   * Project a route's plan to a `ui://` resource — the FOURTH lowering of one plan (FR-001).
   * Deterministic for a fixed (intent, data-version, kit, seed) (FR-012, NFR-002). Emits NO iframe
   * into any Ever Zero-controlled surface (FR-015, NFR-001).
   */
  project(input: McpAppsProjectionInput): UiResource;

  /**
   * Project UNDER the `failClosedCsp` policy (FR-020, D3). Identical to {@link project} except that on
   * an unresolvable grounded origin it honours the configured policy: `deny` (default) throws (fail
   * closed, NFR-003); `json-fallback` returns `{ mode: 'json-fallback' }` so the caller emits NO
   * `ui://` resource and degrades to the SAFE JSON/Markdown projection. A clean grounding always yields
   * `{ mode: 'resource', resource }`. This is the seam the ever.yml `failClosedCsp` selection drives.
   */
  projectOrFallback(input: McpAppsProjectionInput): ProjectionOutcome;

  /**
   * Project a plan that may reference an EXTERNAL URL (governance) — async, because it may
   * fetch + sanitise foreign HTML. Present ONLY when the host enabled the external-URL capability
   * (injected deps). When the plan carries `meta.externalUrl` and its host is on the configured
   * allowlist, the fetched HTML is sanitised through the §58 inert / no-iframe gate and emitted;
   * otherwise it degrades to the inline bundle (off-allowlist ⇒ unsupported, today's behaviour).
   * Secure-by-default: http(s) only, SSRF-guarded, never raw external HTML, never an `<iframe>`.
   */
  projectExternal?(input: McpAppsProjectionInput): Promise<UiResource>;

  /** Wire the schema's tools to a projected resource: resourceUri (current form) + visibility. */
  wireTools(resource: UiResource, tools: readonly Tool[]): ToolUiWiring[];

  /**
   * Route an app-initiated tools/call (over the live `ui/*` bridge) through Ever Zero's NORMAL
   * grounding/provenance/permission stack — the same path a human/MCP request takes. Host approval
   * is ADDITIVE, not a replacement (FR-011, FR-014, §4, §27/§31).
   */
  handleAppCall(call: AppToolCall): Promise<ToolResult>;
}

/** The kernel ProtocolPoint contribution (accumulates beside @ever-zero/mcp/@ever-zero/rest/@ever-zero/llms-txt — §72). */
export interface McpAppsContribution {
  /** stable surface id (Principle 8 — selectable by token in ever.yml). */
  id: McpAppsSurfaceId;
  /** Build the surface from resolved deps; reuses the render kit + projector relay (§58, §75.3). */
  build(deps: SurfaceDeps): McpAppsSurface;
}
