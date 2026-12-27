/**
 * @ever-zero/proto-mcp-apps — the MCP Apps (SEP-1865) `ui://` projection plugin.
 *
 * The FOURTH projection of an Ever Zero UI plan (§3, §36, Principle 7): alongside the human HTML, the
 * JSON/MCP, and the Markdown projections, it lowers the SAME typed plan (§3, §58) to an MCP Apps
 * `ui://` resource (`text/html;profile=mcp-app`) for agent HOSTS (Claude, ChatGPT, Goose). It
 * derives `_meta.ui` CSP/permissions from the GROUNDED data the component reads (restrictive,
 * fail-closed — NFR-003) and wires tools via `_meta.ui.resourceUri` + `visibility`. Built on
 * `@modelcontextprotocol/ext-apps` (FR-013).
 *
 * It CONTRIBUTES to `ProtocolPoint` — it ACCUMULATES beside `@ever-zero/mcp` / `@ever-zero/rest` /
 * `@ever-zero/llms-txt`, never provider-resolves (FR-009, FR-010, Principle 8/9). The MCP-Apps surface is
 * a POST-MVP extension (§36 Table 18 `(extension, post-MVP)`), selectable by token in `ever.yml`
 * (`extensions: [mcp-apps]`), never build-wired.
 *
 * No-iframe scoping (Constitution Principle 6 / §9.4 *Scope*): the no-iframe rule governs the HUMAN
 * projection only. This projection emits an INERT bundle a FOREIGN host frames in its own sandbox;
 * Ever Zero adds NO iframe to any surface it controls (FR-015, NFR-001). The human projection of the same
 * plan is iframe-free and UNCHANGED by installing this plugin (acceptance #9).
 *
 * Traceability: §3, §4, §9.4 *Scope*, §36 (Table 18 + "The MCP-Apps projection"), §72, §75.3,
 * Appendix item 7 (SEP-1865); the design
 * projection/. Spec FR-001..FR-016, NFR-001..NFR-007.
 */

import { definePlugin, ProtocolPoint } from '@ever-zero/plugin';
import type { EverPlugin, ProtocolContribution as KernelProtocolContribution } from '@ever-zero/plugin';

import { mcpAppsContribution, type ContributionOptions } from './contribution.js';
import type { ExternalUiDeps } from './external-ui/external-ui.js';
import type { FailClosedCspMode } from './meta-ui/derive-csp.js';
import { MCP_APPS_SURFACE_ID } from './types.js';

/* ------------------------------------------------------------------ public surface (named exports) */

export {
  projectMcpApp,
  projectMcpAppExternal,
  projectMcpAppOrFallback,
} from './project-ui-resource.js';
export type { ProjectOptions, ProjectExternalOptions } from './project-ui-resource.js';

/* external-URL ui:// capability (governance) — allowlist + SSRF guard + §58 sanitizer */
export {
  resolveExternalUi,
  ExternalUiRejected,
  hashContent,
} from './external-ui/external-ui.js';
export type {
  ExternalUiDeps,
  ResolvedExternalUi,
  ExternalUiRejectReason,
} from './external-ui/external-ui.js';
export { isHostAllowed, isUrlHostAllowed } from './external-ui/host-allowlist.js';
export {
  assertSafeFetchUrl,
  isBlockedAddress,
  SsrfBlockedError,
} from './external-ui/ssrf-guard.js';
export type { HostResolver, ResolvedAddress } from './external-ui/ssrf-guard.js';
export {
  sanitizeExternalHtml,
  scrubHtml,
  assertNoActiveScript,
  assertNoActiveHandler,
  ActiveScriptError,
  ActiveHandlerError,
} from './external-ui/sanitize-html.js';
export type { ExternalFetcher, ExternalFetchResponse } from './external-ui/fetcher.js';

export {
  buildMcpAppsSurface,
  mcpAppsContribution,
  decideVisibility,
} from './contribution.js';
export type { ContributionOptions } from './contribution.js';

export { wireTools, toToolMeta } from './tools/wire-tools.js';
export { isAppCallable } from './tools/visibility-policy.js';

export { buildMetaUi, buildMetaUiOrFallback } from './meta-ui/meta-ui.js';
export type { DisplayPrefs, MetaUiOutcome } from './meta-ui/meta-ui.js';
export {
  deriveCsp,
  deriveCspOrFallback,
  assertNoWildcard,
  FailClosedCspError,
  DEFAULT_FAIL_CLOSED_CSP,
} from './meta-ui/derive-csp.js';
export type { FailClosedCspMode, CspDerivation } from './meta-ui/derive-csp.js';
export { derivePermissions } from './meta-ui/derive-permissions.js';

export { emitBundle, isSelfContained } from './emit-bundle.js';
export type { Delivery, EmittedBundle } from './emit-bundle.js';

export {
  bundleCacheKey,
  cacheKeyParts,
  assertCacheKeyConsistent,
  CacheKeyMismatchError,
} from './determinism/cache-key.js';
export type { BundleCacheKeyParts } from './determinism/cache-key.js';

export {
  assertNoIframe,
  containsIframe,
  IframeInControlledSurfaceError,
} from './no-iframe-guard.js';

export {
  connectAppBridge,
  BRIDGE_SURFACE,
} from './bridge/ext-apps-adapter.js';
export type { ExtApp, AppBridgeOptions } from './bridge/ext-apps-adapter.js';

export {
  createAppCallbackHandler,
  AppVisibilityError,
  EverApprovalRequiredError,
} from './bridge/app-callback.js';
export type {
  AppCallbackOptions,
  VisibilityLookup,
  MutatesLookup,
} from './bridge/app-callback.js';

export {
  MCP_APP_MIME,
  MCP_APPS_SURFACE_ID,
} from './types.js';
export type {
  McpAppMime,
  UiUri,
  McpAppsSurfaceId,
  UIPlan,
  RenderKit,
  Permission,
  GroundingContext,
  Tool,
  UiResource,
  UiMeta,
  CspAllowLists,
  Visibility,
  ToolUiWiring,
  ToolNature,
  VisibilityDecision,
  VisibilityPolicy,
  McpAppsProjectionInput,
  ProjectionOutcome,
  AppToolCall,
  ToolResult,
  PolicyRunner,
  ProjectorRelay,
  SurfaceDeps,
  McpAppsSurface,
  McpAppsContribution,
} from './types.js';

/* ------------------------------------------------------------------ the plugin */

/**
 * Adapt the rich `McpAppsContribution` (`{ id, build(deps) }`) to the looser shape `@ever-zero/plugin`'s
 * `ProtocolPoint` accumulates today (`{ path; build }`). The richer object is a superset; the
 * surface `id` travels alongside as extra metadata the protocol layer reads (cf. `@ever-zero/proto-mcp`,
 * `@ever-zero/llms-txt`). The kernel's `build` is variadic/unknown, so passing the resolved `SurfaceDeps`
 * positionally is sound — the surface narrows it back via its own typed entry point.
 *
 * `path` is a stable, addressable token for the surface. The MCP-Apps projection has no single HTTP
 * mount (it answers an agent-host resource request, not a crawlable URL), so we use the canonical
 * `/mcp-apps` discovery token — stable and conflict-checkable beside the other protocol paths.
 *
 * TODO(M0): drop this adapter once `@ever-zero/plugin`'s `ProtocolPoint` accumulates the typed
 *   `McpAppsContribution` (`{ id, build }`) directly — the conversion is then a plain pass-through.
 */
const MCP_APPS_PATH = '/mcp-apps' as const;

function toKernelContribution(options: ContributionOptions): KernelProtocolContribution {
  const contribution = mcpAppsContribution(options);
  return {
    path: MCP_APPS_PATH,
    // Kernel `build` is variadic/unknown; our build takes the typed SurfaceDeps. Adapt here.
    build: (...args: unknown[]) =>
      contribution.build(args[0] as Parameters<typeof contribution.build>[0]),
    // Carry the stable surface id alongside (read by the protocol layer's accumulation/diagnostics,
    // e.g. `contributions(ProtocolPoint).map(p => p.id)` includes 'mcp-apps' — acceptance #7).
    ...{ id: contribution.id, capabilities: ['read'] as const },
  };
}

/**
 * The RAW ever.yml options object for `@ever-zero/proto-mcp-apps` (the `ever.schema.json`-validated shape,
 * selected under `extensions:`). Every field is optional — a `[mcp-apps]` selection with no options
 * uses the fail-safe defaults. This mirrors `ever.schema.json` (delivery/mutationApproval/
 * externalUiHosts/failClosedCsp); `additionalProperties:false` there rejects unknown keys upstream.
 */
export interface McpAppsEverConfig {
  readonly delivery?: 'text' | 'blob';
  readonly mutationApproval?: 'host' | 'host+ever';
  readonly externalUiHosts?: readonly string[];
  readonly failClosedCsp?: FailClosedCspMode;
}

/**
 * Map the plugin's resolved ever.yml config (the `ever.schema.json`-validated options) into the
 * `ContributionOptions` the surface consumes (FR-016, FR-017, NFR-009). This is the seam that makes
 * `delivery`/`mutationApproval`/`failClosedCsp`/`externalUiHosts` a DECLARATIVE ever.yml selection —
 * "never a code edit" — rather than reachable only through the programmatic `buildMcpAppsSurface` API.
 *
 * `externalUiHosts` is threaded by ASSEMBLING the `ExternalUiDeps` (allowlist + fetch + DNS seams)
 * from a non-empty list: the operator supplies the production seams (`fetch`/`resolve`) — creds-free by
 * default (an empty/absent list yields NO `external`, so `projectExternal` stays unavailable, the
 * first-party-only default). We never fabricate a `fetch`/DNS seam here; the caller injects them so the
 * package remains network-free and testable (the seams are structural, never implicit).
 *
 * @param config the validated ever.yml options (all fields optional)
 * @param seams  optional production seams for the external-URL capability; supply `fetch`+`resolve`
 *               to enable `projectExternal` for the configured `externalUiHosts` (omit ⇒ first-party only)
 */
export function optionsFromEverConfig(
  config: McpAppsEverConfig = {},
  seams?: Pick<ExternalUiDeps, 'fetch' | 'resolve'>,
): ContributionOptions {
  const options: ContributionOptions = {};
  if (config.delivery !== undefined) options.delivery = config.delivery;
  if (config.mutationApproval !== undefined) options.mutationApproval = config.mutationApproval;
  if (config.failClosedCsp !== undefined) options.failClosedCsp = config.failClosedCsp;
  // External-URL capability: only when BOTH a non-empty allowlist AND the production seams are given.
  const hosts = config.externalUiHosts ?? [];
  if (hosts.length > 0 && seams) {
    options.external = { allowlist: [...hosts], fetch: seams.fetch, resolve: seams.resolve };
  }
  return options;
}

/**
 * Construct the `@ever-zero/proto-mcp-apps` plugin with explicit options (FR-016, FR-017). The factory
 * mirrors the established `create*Plugin(options)` convention (`createLogsPlugin`,
 * `createRivetRunnerPlugin`, `createKitHtmlPlugin`, …): a host that resolves the plugin's ever.yml
 * config passes it through `optionsFromEverConfig` and hands the result here, so the declarative
 * `delivery`/`mutationApproval`/`failClosedCsp`/`externalUiHosts` selections reach the accumulated
 * contribution — the gap the default export left open (its `register` had no config to read).
 *
 * `register(reg)` adds ONE MCP-Apps contribution to `ProtocolPoint` (accumulating — it coexists with
 * `proto-rest`, `proto-mcp`, `llms-txt`, and later `proto-graphql`; FR-009, FR-010). Declares
 * least-privilege `needs` via the manifest (FR-016) — the surface reads the plan/grounding through the
 * resolved providers, so it needs no direct network/fs/secret grant of its own (NFR-005).
 */
export function createMcpAppsPlugin(options: ContributionOptions = {}): EverPlugin {
  return definePlugin({
    name: '@ever-zero/proto-mcp-apps',
    register(reg) {
      reg.get(ProtocolPoint).add(toKernelContribution(options));
    },
  });
}

/**
 * The default `@ever-zero/proto-mcp-apps` plugin (fail-safe defaults). Equivalent to
 * `createMcpAppsPlugin()` — kept as the default export for back-compat. A host that wants the
 * ever.yml knobs (FR-017) uses {@link createMcpAppsPlugin} with {@link optionsFromEverConfig}.
 */
export default createMcpAppsPlugin();

/** The stable surface id, re-exported for tests/diagnostics (acceptance #7). */
export const SURFACE_ID = MCP_APPS_SURFACE_ID;

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = '0.0.0';
