/**
 * @ever-zero/proto-mcp-apps — the `ProtocolPoint` contribution (FR-009, FR-010, §72).
 *
 * The MCP-Apps surface registers as a `ProtocolPoint` CONTRIBUTION that ACCUMULATES beside
 * `@ever-zero/mcp` / `@ever-zero/rest` / `@ever-zero/llms-txt` (and later `@ever-zero/proto-graphql`) — it never
 * provider-resolves and never replaces another surface (Principle 8/9, §36 Table 18). Installing it
 * does NOT disable, alter, or take precedence over the human-HTML / JSON-MCP / Markdown projections
 * of the same plan (FR-010, additive).
 *
 * The contribution's `build(deps)` returns the `McpAppsSurface`:
 *   - `project(input)` — the FOURTH lowering, behind the injected projector relay (§75.3). When the
 *     relay is provided it IS used (one plan, four projections — never a duplicated planner, NFR-004);
 *     otherwise we project directly via `projectMcpApp` (the standalone/day-0 path).
 *   - `wireTools(resource, tools)` — attach `_meta.ui.resourceUri` (current form) + visibility.
 *   - `handleAppCall(call)` — route app callbacks through Ever Zero's grounding stack (FR-011).
 *
 * Spec: FR-009, FR-010, FR-011, NFR-004, NFR-005. Design: §36 Table 18, §72, §75.3.
 */

import {
  projectMcpApp,
  projectMcpAppExternal,
  projectMcpAppOrFallback,
  type ProjectionOutcome,
} from './project-ui-resource.js';
import { DEFAULT_FAIL_CLOSED_CSP, type FailClosedCspMode } from './meta-ui/derive-csp.js';
import type { ExternalUiDeps } from './external-ui/external-ui.js';
import { wireTools } from './tools/wire-tools.js';
import { decideVisibility } from './tools/visibility-policy.js';
import { createAppCallbackHandler } from './bridge/app-callback.js';
import type {
  AppToolCall,
  McpAppsContribution,
  McpAppsProjectionInput,
  McpAppsSurface,
  SurfaceDeps,
  Tool,
  ToolResult,
  ToolUiWiring,
  UiResource,
  Visibility,
} from './types.js';
import { MCP_APPS_SURFACE_ID } from './types.js';

/** Options the contribution forwards (delivery mode + mutation-approval policy, from ever.yml). */
export interface ContributionOptions {
  delivery?: 'text' | 'blob';
  mutationApproval?: 'host' | 'host+ever';
  /**
   * The `failClosedCsp` policy (`ever.schema.json#failClosedCsp`, D3, FR-020). When a grounded origin
   * cannot be resolved at projection time:
   *   - `deny` (default) — fail CLOSED: the projection throws, never emitting a permissive CSP (NFR-003).
   *   - `json-fallback`  — degrade to the SAFE JSON/Markdown projection (no `ui://` inert HTML).
   * Threaded into `surface.projectOrFallback` so the ever.yml selection has a real end-to-end effect
   * (the gap: without this the `json-fallback` selection was inert — `project()` always threw).
   */
  failClosedCsp?: FailClosedCspMode;
  /**
   * The injected external-URL deps (host allowlist + `fetch`-like seam + DNS-resolver seam). Present
   * ONLY when the host enables the governance external-URL capability; its presence is what powers
   * `surface.projectExternal`. Absent ⇒ external-URL projection is unavailable (first-party only) —
   * the additive, opt-in default. The allowlist defaults to `[]` (no external host) even when present.
   */
  external?: ExternalUiDeps;
}

/**
 * Build the MCP-Apps surface from resolved deps. Reuses the injected render kit + projector relay
 * (§58, §75.3): `project()` prefers `deps.project` (the relay's fourth target) and falls back to the
 * standalone `projectMcpApp`. App callbacks route through `deps.policy` (Ever Zero's grounding stack).
 */
export function buildMcpAppsSurface(
  deps: SurfaceDeps,
  options: ContributionOptions = {},
): McpAppsSurface {
  // The tools wired in this build, so the app-callback boundary can resolve each tool's visibility
  // (a tool lacking "app" is rejected — FR-008) and its mutation nature (the `host+ever` second gate
  // applies to mutating calls only — FR-024). Both populated by `wireTools` keyed by tool name.
  const visibilityByTool = new Map<string, Visibility>();
  const mutatesByTool = new Map<string, boolean>();

  const project = (input: McpAppsProjectionInput): UiResource => {
    // Prefer the projector relay (the FOURTH target behind §75.3) when provided — one plan, four
    // projections, never a duplicated planner (NFR-004). Otherwise project directly.
    if (typeof deps.project === 'function') {
      return deps.project(input);
    }
    return projectMcpApp(
      input,
      options.delivery ? { delivery: options.delivery } : {},
    );
  };

  // The `failClosedCsp` policy the fallback-aware projection honours (default `deny` — NFR-003).
  const failClosedCsp: FailClosedCspMode = options.failClosedCsp ?? DEFAULT_FAIL_CLOSED_CSP;

  // Project UNDER the `failClosedCsp` policy (FR-020, D3): on an unresolvable grounded origin, `deny`
  // still throws (fail-closed, unchanged) while `json-fallback` returns a directive to emit NO `ui://`
  // resource and degrade to the JSON/Markdown projection. This is what makes the ever.yml
  // `failClosedCsp: json-fallback` selection actually reach the projection path (the gap). The relay
  // path (when injected) has no unresolvable-origin failure mode of its own — it always yields a
  // resource — so we wrap its result as `{ mode: 'resource' }`; the standalone path applies the policy.
  const projectOrFallback = (input: McpAppsProjectionInput): ProjectionOutcome => {
    if (typeof deps.project === 'function') {
      return { mode: 'resource', resource: deps.project(input) };
    }
    return projectMcpAppOrFallback(
      input,
      failClosedCsp,
      options.delivery ? { delivery: options.delivery } : {},
    );
  };

  // The EXTERNAL-URL projection (governance) — available ONLY when external deps were injected. When a
  // plan carries `meta.externalUrl` and its host is on the allowlist, this fetches + sanitises +
  // emits the inert bundle; otherwise it degrades to the inline bundle (off-allowlist = unsupported).
  const projectExternal = options.external
    ? (input: McpAppsProjectionInput): Promise<UiResource> =>
        projectMcpAppExternal(input, {
          external: options.external!,
          ...(options.delivery ? { delivery: options.delivery } : {}),
        })
    : undefined;

  const wire = (resource: UiResource, tools: readonly Tool[]): ToolUiWiring[] => {
    const wirings = wireTools(resource, tools);
    // Record visibility + mutation nature per tool for the app-callback boundary checks.
    tools.forEach((tool, i) => {
      const w = wirings[i];
      if (w) visibilityByTool.set(tool.name, w.visibility);
      mutatesByTool.set(tool.name, tool.nature.mutates === true);
    });
    return wirings;
  };

  const handleAppCall = createAppCallbackHandler(deps.policy, {
    visibilityOf: (tool: string) => visibilityByTool.get(tool),
    mutatesOf: (tool: string) => mutatesByTool.get(tool),
    ...(options.mutationApproval ? { mutationApproval: options.mutationApproval } : {}),
  });

  return {
    project,
    projectOrFallback,
    ...(projectExternal ? { projectExternal } : {}),
    wireTools: wire,
    handleAppCall: (call: AppToolCall): Promise<ToolResult> => handleAppCall(call),
  };
}

/**
 * The kernel `ProtocolPoint` contribution `@ever-zero/proto-mcp-apps` registers. Stable id `mcp-apps`
 * (selectable by token in `ever.yml`), `build(deps)` returns the surface. It ACCUMULATES — it does
 * not replace `@ever-zero/mcp`/`@ever-zero/rest`/`@ever-zero/llms-txt` (FR-009, FR-010).
 */
export function mcpAppsContribution(options: ContributionOptions = {}): McpAppsContribution {
  return {
    id: MCP_APPS_SURFACE_ID,
    build: (deps: SurfaceDeps): McpAppsSurface => buildMcpAppsSurface(deps, options),
  };
}

/** Re-export the policy helper so the contribution's visibility rule is a single source of truth. */
export { decideVisibility };
