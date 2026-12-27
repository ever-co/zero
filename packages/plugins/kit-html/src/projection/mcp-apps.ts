/**
 * MCP Apps / MCP-UI agent projection — the IR → `ui://` lowering HOOK (SEP-1865).
 *
 * Feature 025-mcp-apps-projection. Mirrors docs/specs/025-mcp-apps-projection/contracts/
 * mcp-apps-projection.contract.ts and ./data-model.md. This is the FOURTH projection of an Ever Zero UI
 * plan: alongside the human-HTML, JSON/MCP, and Markdown projections, it lowers the SAME typed UI
 * plan (§3, §58) to an MCP Apps `ui://` resource — a self-contained `text/html;profile=mcp-app`
 * document — for agent HOSTS (Claude, ChatGPT, Goose).
 *
 * The kit (`@ever-zero/kit-html`) owns the render-kit, so the lowering HOOK lives here and the swappable
 * `@ever-zero/proto-mcp-apps` ProtocolPoint plugin REUSES it (§36 "reuses the render kit"; CON-001). The
 * plugin adds the kernel registration + the live `ui/*` JSON-RPC-over-postMessage bridge + the
 * grounded-callback routing; this module is the deterministic, pinnable bundle + `_meta.ui`
 * derivation + tool↔UI wiring.
 *
 * No-iframe scoping (Constitution P6 / §9.4 *Scope*, NFR-001/FR-015): the no-iframe rule governs
 * the HUMAN projection only. This projection emits an INERT bundle (produced by the kit's no-iframe
 * stack — see ../renderer/render-html: server-side execution, signal-island hook points, escaping)
 * that a FOREIGN host frames in ITS OWN sandbox per SEP-1865. Ever Zero adds NO iframe to any surface it
 * controls; the human projection of the same plan stays iframe-free and unchanged.
 *
 * Determinism (P3, FR-012/NFR-002): for a fixed `(intent, data-version, kit, seed)` the bundle is
 * byte-identical (renderHtml is deterministic; the seed/data-version/intent are folded into the
 * `ui://` uri). The per-session `ui/*` bridge is live and is NOT part of this bundle.
 *
 * Grounding-as-CSP (P5, FR-005/NFR-003): `_meta.ui.csp` is DERIVED from the grounded origins the
 * component reads and is never wider than them; un-needed axes default empty (restrictive); a source
 * whose origin cannot be resolved triggers FAIL-CLOSED rather than a permissive CSP.
 */

import type { UIPlan } from "../ir/ir-types.js";
import { renderHtml } from "../renderer/render-html.js";
import type { KitAssets } from "../renderer/kit-assets.js";

// ---------------------------------------------------------------------------
// SEP-1865 constants (research brief; §36)
// ---------------------------------------------------------------------------

/** The MVP mime profile for an MCP App resource. MUST be exactly this string (FR-002). */
export const MCP_APP_MIME = "text/html;profile=mcp-app" as const;
export type McpAppMime = typeof MCP_APP_MIME;

/** The required resource URI scheme (FR-002). */
export type UiUri = `ui://${string}`;

// ---------------------------------------------------------------------------
// Projection input — the SAME plan the other three projections consume (FR-001, P7)
// ---------------------------------------------------------------------------

/**
 * What the plan was grounded against (§5, §27): the concrete origins the component reads (drives the
 * CSP allow-lists, FR-005) and the device capabilities it declared (drives `permissions`, FR-006).
 */
export interface GroundingContext {
  /** Concrete origins the component reads, by axis — the source of the CSP allow-lists (FR-005). */
  readonly sources: {
    readonly connect: readonly string[];
    readonly resource: readonly string[];
    readonly frame: readonly string[];
    readonly baseUri: readonly string[];
  };
  /** Capability needs the component declared — the source of `_meta.ui.permissions` (FR-006). */
  readonly declaredPermissions: readonly Permission[];
  /** Data-version/intent for the deterministic cache key + the `ui://` uri (FR-012). */
  readonly dataVersion: string;
  readonly intent: string;
}

export interface McpAppsProjectionInput {
  /** The typed UI plan that also lowers to human HTML / JSON-MCP / Markdown (§3, §58). */
  readonly plan: UIPlan;
  /** What the plan was grounded against — the data sources/versions + origins it reads (§5, §27). */
  readonly grounding: GroundingContext;
  /** Optional kit assets (inert stylesheets) inlined into the self-contained bundle (§58). */
  readonly kit?: KitAssets;
  /** Deterministic seed; with intent + data-version + kit it keys the cached static bundle (FR-012). */
  readonly seed: string;
}

// ---------------------------------------------------------------------------
// The emitted resource (FR-002, FR-003)
// ---------------------------------------------------------------------------

/** A self-contained, inert MCP Apps `ui://` resource (SEP-1865). */
export interface UiResource {
  /** MUST start with `ui://` (FR-002). */
  readonly uri: UiUri;
  /** MUST equal `text/html;profile=mcp-app` (FR-002). */
  readonly mimeType: McpAppMime;
  /** Inline HTML — exactly one of text|blob is present. */
  readonly text?: string;
  /** Base64 HTML — exactly one of text|blob is present. */
  readonly blob?: string;
  /** The MCP-Apps metadata block (FR-004). */
  readonly _meta: { readonly ui: UiMeta };
}

// ---------------------------------------------------------------------------
// _meta.ui — derived from grounded data, restrictive by default (FR-004-FR-006, NFR-003)
// ---------------------------------------------------------------------------

export interface UiMeta {
  /** CSP allow-lists derived from the grounded data the component reads (FR-005, NFR-003). */
  readonly csp: CspAllowLists;
  /** Device capabilities — EMPTY unless the component declares a need (FR-006). */
  readonly permissions: readonly Permission[];
  /** Optional border/display preferences (FR-004). */
  readonly display?: { readonly border?: boolean; readonly preferredSize?: { w?: number; h?: number } };
}

export type Permission = "camera" | "microphone" | "geolocation" | "clipboard-write";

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
  readonly connectDomains: readonly string[];
  readonly resourceDomains: readonly string[];
  readonly frameDomains: readonly string[];
  readonly baseUriDomains: readonly string[];
}

// ---------------------------------------------------------------------------
// Tool <-> UI wiring + visibility policy (FR-007, FR-008)
// ---------------------------------------------------------------------------

/** default ["model","app"]; a tool lacking "app" is NOT callable from the app surface. */
export type Visibility = ["model"] | ["app"] | ["model", "app"];

/**
 * Emitted onto a tool as `_meta.ui = { resourceUri, visibility }`.
 * The deprecated `_meta["ui/resourceUri"]` form MUST NEVER be emitted (FR-007).
 */
export interface ToolUiWiring {
  readonly resourceUri: UiUri;
  readonly visibility: Visibility;
}

export interface ToolNature {
  /** TRUE if calling the tool mutates state (§36 "mutating tools require 'app' plus host approval"). */
  readonly mutates: boolean;
  /** TRUE if the author marks the tool model-only (excluded from the app surface). */
  readonly modelOnly?: boolean;
}

export interface Tool {
  readonly name: string;
  readonly nature: ToolNature;
}

export interface VisibilityDecision {
  readonly visibility: Visibility;
  /** TRUE when the host MUST require explicit approval for a UI-initiated call (FR-008). */
  readonly requiresHostApproval: boolean;
}

/**
 * The deterministic visibility policy (FR-008, §36):
 *   modelOnly         -> { ["model"],        approval: false }   // not app-callable
 *   read  (mutates=0) -> { ["model","app"],  approval: false }
 *   mutate(mutates=1) -> { ["model","app"],  approval: true  }   // "app" gated by host approval
 */
export function decideVisibility(nature: ToolNature): VisibilityDecision {
  if (nature.modelOnly) return { visibility: ["model"], requiresHostApproval: false };
  if (nature.mutates) return { visibility: ["model", "app"], requiresHostApproval: true };
  return { visibility: ["model", "app"], requiresHostApproval: false };
}

// ---------------------------------------------------------------------------
// CSP derivation — grounding posture mapped onto CSP, restrictive + fail-closed (FR-005, NFR-003)
// ---------------------------------------------------------------------------

/** Thrown when a grounded source cannot be resolved to a concrete origin — fail-closed (NFR-003). */
export class CspDerivationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CspDerivationError";
  }
}

/** A resolvable origin: a concrete scheme://host[:port] (no `*`, no wildcard, no empty host). */
function isResolvableOrigin(origin: string): boolean {
  if (!origin || origin.includes("*")) return false;
  try {
    const u = new URL(origin);
    return !!u.host;
  } catch {
    return false;
  }
}

/** Normalize a source to its concrete origin, or fail closed (NFR-003 — never widen to `*`). */
function toOrigin(source: string): string {
  if (!isResolvableOrigin(source)) {
    throw new CspDerivationError(
      `grounded source "${source}" cannot be resolved to a concrete origin (fail-closed, NFR-003)`,
    );
  }
  return new URL(source).origin;
}

function deriveAxis(sources: readonly string[]): readonly string[] {
  // Dedupe + sort for determinism (P3); each entry is a concrete origin (fail-closed if not).
  return Object.freeze([...new Set(sources.map(toOrigin))].sort());
}

/**
 * Derive the four restrictive CSP axes from the grounded sources (FR-005). Each axis contains ONLY
 * the origins the component reads; an un-needed axis is empty (restrictive default). Any source that
 * cannot be resolved to a concrete origin throws {@link CspDerivationError} (fail-closed, NFR-003) —
 * the caller (the plugin) decides the closed behavior (omit the resource / deny). No axis is `*`.
 */
export function deriveCsp(grounding: GroundingContext): CspAllowLists {
  return Object.freeze({
    connectDomains: deriveAxis(grounding.sources.connect),
    resourceDomains: deriveAxis(grounding.sources.resource),
    frameDomains: deriveAxis(grounding.sources.frame),
    baseUriDomains: deriveAxis(grounding.sources.baseUri),
  });
}

// ---------------------------------------------------------------------------
// The projection (FR-001/002/003/012, NFR-001/002)
// ---------------------------------------------------------------------------

/** Build a deterministic, scheme-conformant `ui://` uri from the grounding key (FR-002, FR-012). */
function uiUriFor(plan: UIPlan, grounding: GroundingContext, seed: string): UiUri {
  const slug = (s: string): string =>
    (s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "x";
  return `ui://${slug(plan.catalogId)}/${slug(grounding.intent)}/${slug(grounding.dataVersion)}-${slug(seed)}` as UiUri;
}

/**
 * Wrap the kit's inert HTML body into a self-contained `text/html;profile=mcp-app` document (FR-003).
 * The bundle is host-agnostic (NFR-007): NO host-specific sandbox attribute, NO `Permissions-Policy`,
 * NO iframe — the foreign host applies those (FR-015, NFR-001). The CSP is advisory in `_meta.ui`;
 * we additionally pin it inline as a `<meta http-equiv>` so the bundle is inert even before framing.
 */
function selfContainedBundle(bodyHtml: string, csp: CspAllowLists): string {
  const join = (a: readonly string[]): string => (a.length > 0 ? a.join(" ") : "'none'");
  // A restrictive, derived CSP — never `*` (NFR-003). default-src 'none' is the closed baseline.
  const cspContent = [
    "default-src 'none'",
    `connect-src ${join(csp.connectDomains)}`,
    `img-src ${join(csp.resourceDomains)}`,
    `style-src ${join(csp.resourceDomains)} 'unsafe-inline'`,
    `font-src ${join(csp.resourceDomains)}`,
    `media-src ${join(csp.resourceDomains)}`,
    `frame-src ${join(csp.frameDomains)}`,
    `base-uri ${join(csp.baseUriDomains)}`,
  ].join("; ");
  return (
    `<!DOCTYPE html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${cspContent.replace(/"/g, "&quot;")}">` +
    `</head><body>${bodyHtml}</body></html>`
  );
}

/**
 * Project a route's plan to a `ui://` resource — the FOURTH lowering of one plan (FR-001).
 *
 * Deterministic for a fixed `(intent, data-version, kit, seed)`; cacheable on the human-HTML keys
 * (FR-012, NFR-002). Built on the kit's inert no-iframe renderer; emits NO iframe into any
 * Ever Zero-controlled surface (FR-015, NFR-001). Fails closed on an unresolvable grounded origin
 * (throws {@link CspDerivationError}; NFR-003) rather than emitting a permissive CSP.
 */
export function projectMcpApp(input: McpAppsProjectionInput): UiResource {
  const csp = deriveCsp(input.grounding); // throws (fail-closed) on an unresolvable origin (NFR-003)
  const { html } = renderHtml(input.plan, input.kit); // inert, no-iframe, escaped (FR-003)
  const bundle = selfContainedBundle(html, csp);
  const uri = uiUriFor(input.plan, input.grounding, input.seed);

  const meta: UiMeta = {
    csp,
    // Least authority: empty unless the component declared a need (FR-006).
    permissions: Object.freeze([...input.grounding.declaredPermissions]),
  };

  return {
    uri,
    mimeType: MCP_APP_MIME,
    text: bundle,
    _meta: { ui: meta },
  };
}

/**
 * Wire the schema's tools to a projected resource (FR-007, FR-008): each tool gets the CURRENT
 * `_meta.ui.resourceUri` form (never the removed `_meta["ui/resourceUri"]`) + a `visibility` from
 * the deterministic policy. A tool lacking `"app"` is NOT callable from the app surface.
 */
export function wireTools(resource: UiResource, tools: readonly Tool[]): ToolUiWiring[] {
  return tools.map((tool) => ({
    resourceUri: resource.uri,
    visibility: decideVisibility(tool.nature).visibility,
  }));
}
