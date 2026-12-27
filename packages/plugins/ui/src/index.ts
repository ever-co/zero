/**
 * @ever-zero/plugin-ui — the `0 ui` dashboard. Ever Zero's open-source, Git-backed control surface for teams and
 * projects. See Ever_Framework_Design.pdf §67.
 *
 * It is itself an Ever Zero app: the Agent renders the dashboard from an `ever-workspace` repo (a registry
 * of teams + projects, project ↔ repo). Run locally via `0 ui [path]` (single team). one-app.ever.co
 * wraps it to add multi-team, billing, and hosted execution (private — see `platform`).
 *
 * This module is the importable surface: the plugin instance (for the kernel), the workspace data
 * model + validators, the vendor-free `EverAuthAdapter` contract, the render kit IR, and the server
 * /console runtime types. The dashboard NEVER imports an auth vendor (FR-012, NFR-004).
 */

// --- The plugin instance (kernel-facing) -------------------------------------
export { default as uiPlugin, authAdapterFromContext, uiCommandContribution } from './plugin.js';
// The package DEFAULT export the kernel's on-disk discovery loads: `defaultImport`
// (packages/kernel/src/discovery/discover.ts) unwraps `mod.default ?? mod` and requires a EverPlugin
// OBJECT with a string `name`. Re-exporting the plugin ONLY under the named `uiPlugin` above left the
// package with NO `mod.default`, so `0 add @ever-zero/plugin-ui` + a real boot would DROP the plugin (the
// dashboard silently never bound). Re-export the default too — additive (the named `uiPlugin` stays for
// programmatic callers), matching every other first-party plugin (logs/proto-rest/git-github/runner-*).
export { default } from './plugin.js';

// --- Manifest --------------------------------------------------------------
export { UI_MANIFEST, UI_PLUGIN_NAME, UI_CONSOLE_TOOLS } from './manifest.js';

// --- Auth: the vendor-free EverAuthAdapter contract + consumer ----------------
export {
  AuthError,
  isAuthError,
  isAuthErrorReason,
  AUTH_ERROR_REASONS,
} from './auth/contract.js';
export type {
  EverAuthAdapter,
  CurrentUser,
  GitHubToken,
  AuthError as AuthErrorClass,
  AuthErrorReason,
  AuthErrorShape,
} from './auth/contract.js';
export { DashboardAuth } from './auth/adapter.js';
export { AuthProviderRef, everAuthAdapterFrom } from './auth/tokens.js';
export type { ResolvedAuthLike } from './auth/tokens.js';

// --- Workspace data model + validators ---------------------------------------
export type {
  RepoPointer,
  WorkspaceConfig,
  TeamConfig,
  Member,
  Role as WorkspaceRole,
  InferredSetup,
  ProjectRegistryEntry,
  Workspace as WorkspaceModel,
  WorkspaceState,
  ProjectDataRepo,
  RegistryRepoState,
} from './workspace/model.js';
export {
  parseWorkspaceConfig,
  parseTeamConfig,
  parseProjectEntry,
  parseRepoPointer,
  expectValid,
  // 052-domains: the additive deploy widening + the BINDING legacy-union helper (FR-012/FR-021)
  attachedDomainsOf,
  PROJECT_DEPLOY_KEYS,
} from './workspace/registry-schema.js';
export type { ParseResult, ParseIssue } from './workspace/registry-schema.js';

// --- 052 Domains surface: projection + contributed page + creds-free default provider -----------
export {
  renderDomains,
  renderDomainDetail,
  domainStatusBadge,
  domainDetailRoute,
  DOMAINS_ROUTE,
  DOMAIN_DETAIL_PATTERN,
  DOMAINS_EMPTY_TEXT,
} from './render/render-domains.js';
export {
  domainsPage,
  domainDetailPage,
  domainsSurfaceContribution,
} from './surface/domains-page.js';
export {
  createDefaultDomainsProvider,
  createRegistryDomainsMirror,
  hasDomainsSnapshot,
} from './surface/default-domains-provider.js';
export type { DefaultDomainsProviderOptions } from './surface/default-domains-provider.js';

// --- 051 Ever Zero Secrets surface: projection + contributed page (FR-015/FR-019/FR-020/FR-021) ------
export {
  renderSecrets,
  providerSwitcherSection,
  maskedSecretsKeyValue,
  secretsTable,
  descriptorFormSection,
  SECRETS_ROUTE,
  SECRETS_TITLE,
  SECRETS_EMPTY_TEXT,
} from './render/render-secrets.js';
export type { SecretsBackendInfo } from './render/render-secrets.js';
export {
  secretsPage,
  secretsSurfaceContribution,
  hasSecretsSnapshot,
} from './render/secrets-page.js';
export type { SecretsSnapshotCapable } from './render/secrets-page.js';

// --- 053 Plugins surface: projection + contributed pages (FR-010/FR-018/FR-024..FR-029) ---------
export {
  projectPluginsList,
  projectPluginDetail,
  projectPluginNotFound,
  toggleAffordance,
  secretsSubForm,
  PLUGINS_ROUTE,
  PLUGIN_DETAIL_ROUTE_PATTERN,
  PLUGINS_TITLE,
  PLUGINS_EMPTY_TEXT,
} from './render/render-plugins.js';
export {
  pluginsPage,
  pluginDetailPage,
  pluginsSurfaceContribution,
  hasPluginsSnapshot,
} from './surface/plugins-page.js';
export type { PluginsSnapshotCapable } from './surface/plugins-page.js';
export {
  resolveWorkspace,
  resolveWorkspacePath,
  tryResolveWorkspace,
  WorkspaceResolutionError,
} from './workspace/resolve-workspace.js';
export type { ResolvedWorkspace, WorkspaceResolutionReason } from './workspace/resolve-workspace.js';
export { readRegistry, listProjectFiles } from './workspace/read-registry.js';
export {
  createProject,
  buildProjectEntry,
  projectEntryPath,
  DuplicateProjectError,
  DEFAULT_MAX_PROJECT_NAME_LENGTH,
} from './workspace/create-project.js';
export type { CreateProjectInput } from './workspace/create-project.js';
export {
  registryRepoState,
  projectDataRepoAccess,
  isRegistryPath,
} from './workspace/repo-state.js';
export type { GitStatusPort, RepoAccessPort } from './workspace/repo-state.js';
export {
  gitStatusPortFromCli,
  octokitRepoAccessPort,
  parsePorcelainV1,
  accessFromStatus,
} from './workspace/repo-state-defaults.js';
export type {
  GitStatusPortOptions,
  RepoAccessPortOptions,
} from './workspace/repo-state-defaults.js';

// --- Render kit (IR) + dashboard projection ----------------------------------
export {
  CATALOG,
  NODE_KINDS,
  MASKED_VALUE_PLACEHOLDER,
  assertNoIframe,
  isNodeKind,
  childNodesOf,
  walkNodes,
} from './render/kit/catalog.js';
export { renderNodeWith } from './render/renderer-contract.js';
export type { ComponentMap } from './render/renderer-contract.js';
export type {
  DashboardNode,
  DashboardCatalog,
  NodeKind,
  NodeValue,
  HeadingNode,
  TextNode,
  LinkNode,
  FieldNode,
  ListNode,
  CardNode,
  BadgeNode,
  ConsoleMountNode,
  ActionNode,
  SectionNode,
  GridNode,
  DetailListNode,
  StatusBadgeNode,
  AlertNode,
  ButtonLinkNode,
  ConsoleV2PanelNode,
  ConnectionPanelNode,
  NavNode,
  TableNode,
  KeyValueNode,
  LogStreamNode,
  MetricNode,
} from './render/kit/catalog.js';

// --- 048 UI-surface spine: the DashboardPage registry + PageDataResolver + nav composition ------
export {
  BUILT_IN_PLUGIN,
  DuplicatePageError,
  createPageRegistry,
  foldContributions,
  createPageDataResolver,
  projectPageView,
} from './render/page-registry.js';
export type {
  DashboardPage,
  DashboardPageRegistry,
  PageRoute,
  PageTier,
  PageContext,
  PageProviderRef,
  PageProviderBindings,
  PageDataResolver,
  PageMatch,
  RegisteredPage,
  UiSurfaceContribution,
  DuplicatePageReason,
  RejectedContributionPage,
  FoldResult,
} from './render/page-registry.js';
export {
  builtInPages,
  builtInSingleProjectPage,
  builtInRegistry,
  builtInSingleProjectRegistry,
  PROJECT_ROUTE_PATTERN,
} from './render/built-in-pages.js';
export type { BuiltInPageDeps, SingleProjectPageDeps } from './render/built-in-pages.js';
export { buildNav, composeNav } from './render/render-nav.js';
export type { NavActiveContext } from './render/render-nav.js';

// --- 049 Deployments control surface: projectors + pages + the creds-free local read port --------
export {
  projectDeploymentsList,
  projectDeploymentDetail,
  DEPLOYMENTS_ROUTE,
  DEPLOYMENT_DETAIL_ROUTE_PATTERN,
  DEPLOYMENTS_EMPTY_TEXT,
} from './render/render-deployments.js';
export type {
  DeploymentEnvironment,
  DeploymentLifecycleStatus,
  DeploymentRecordView,
  CurrentDeploymentPointerView,
  DeploymentsReadModel,
  DeploymentDetailReadModel,
} from './render/render-deployments.js';
export { lifecycleBadge, urlBadge, urlCellText } from './render/deployment-badges.js';
export {
  deploymentsPage,
  deploymentDetailPage,
  deploymentsSurfaceContribution,
} from './surface/deployments-page.js';
export {
  createLocalDeploymentsReadPort,
  DEPLOYMENTS_INDEX_PATH,
} from './surface/local-deployments.js';
export type { DeploymentsReadPort, LocalDeploymentsFilter } from './surface/local-deployments.js';
export {
  withDefaultProviderBindings,
  withDefaultSurfaceContributions,
} from './command/ui-command.js';
// --- 050 Logs surface: the /logs DashboardPage @ever-zero/plugin-logs contributes (FR-022/FR-027) -----
export {
  LOGS_PLUGIN_NAME,
  LOGS_ROUTE,
  LOG_TABLE_COLUMNS,
  DEFAULT_LOGS_LIMIT,
  LOGS_NOT_CONFIGURED_TEXT,
  LOGS_EMPTY_TEXT,
  parseLogsFilter,
  paramsFromRoute,
  logQueryFromFilter,
  projectLogTable,
  createLogsPage,
  createLogsSurfaceContribution,
} from './surfaces/logs/index.js';
export type { LogsFilter, SyncQueryableLogsProvider } from './surfaces/logs/index.js';

// --- 048 consumable half: JSON API + validator + authorization seam ------------------------------
// (Also exposed via the dedicated `@ever-zero/plugin-ui/api` subpath — see src/api/index.ts, FR-025.)
export {
  parseRenderedView,
  serializeView,
  UI_API_VERSION,
} from './validate/parse-rendered-view.js';
export type {
  ApiEnvelope,
  ViewParseIssue,
  ViewParseResult,
} from './validate/parse-rendered-view.js';
export {
  UI_API_ROOT,
  UI_API_PREFIX,
  UI_API_ENDPOINTS,
  JSON_CONTENT_TYPE,
  handleApiRequest,
  apiError,
} from './server/api.js';
export type {
  PagesResponse,
  ViewResponse,
  SurfacesResponse,
  ApiErrorBody,
  ApiErrorCode,
  ApiResponse,
  ApiRequestDeps,
  ApiCorsConfig,
} from './server/api.js';
export {
  ALLOW_ALL_SCOPE,
  allowAllAuthorizationPort,
  pageAllowed,
  projectAllowed,
  matchAllowed,
  scopeEntries,
  scopeWorkspaceProjects,
  BUILT_IN_PROJECT_PAGE_IDS,
  intersectScopes,
  composeAuthorizationPorts,
  hostedAuthorizationPort,
  HOSTED_PAGE_IDS,
} from './server/authorize.js';
export type { AuthorizationPort, AuthorizationRequest, ViewerScope } from './server/authorize.js';

// --- Git/connection surface: the serialisable host-bound action contract + factory ---------------
export {
  CONNECTION_INTENTS,
  INTENT_CONNECT,
  INTENT_CHANGE,
  INTENT_DISCONNECT,
  buildConnectionPanel,
} from './render/actions/contract.js';
export type {
  ConnectionIntent,
  ConnectionScope,
  ConnectionStatus,
  ConnectionFacts,
  ConnectionCaps,
  ConnectionRoutes,
  ConnectionAffordance,
  HostAction,
  FormField,
  FormFieldKind,
  FormFieldAsyncSource,
  FormFieldOption,
  ConfirmGuard,
  ActionBinding,
  BuildConnectionPanelInput,
} from './render/actions/contract.js';
export {
  renderProjectList,
  renderSettings,
  renderProjectView,
  renderSingleProjectView,
  renderConnectionSection,
  CLI_READ_ONLY_CONNECTION_CAPS,
  dataRepoUrl,
  RenderTier,
  RENDER_KIT_VERSION,
  DEFAULT_RENDERER,
  UNSET_PLACEHOLDER,
} from './render/render-dashboard.js';
export type {
  RenderedView,
  SingleProjectViewOptions,
  ConnectionSectionOptions,
} from './render/render-dashboard.js';
export {
  projectDashboardHtml,
  escapeHtml,
  safeInternalHref,
  safeExternalHref,
} from './render/project-html.js';
export type { HydrationAssets } from './render/project-html.js';

// --- 019 FR-010/FR-017: the request-time render-through-`RenderEngineRef` path (over the runtime
//     two-layer cache + tiers) + the creds-free default DashboardNode render engine. ADDITIVE — the
//     hand-rolled `projectDashboardHtml` above stays the fallback when no engine is resolved. --------
export {
  renderThroughEngine,
  createDashboardRenderTiers,
  dashboardDataVersion,
} from './render/render-through-engine.js';
export type {
  DashboardRenderEngine,
  DashboardRenderTiers,
  DashboardRenderVia,
  EngineRenderResult,
  RenderThroughEngineOptions,
  CacheProvider as DashboardCacheProvider,
} from './render/render-through-engine.js';
export { createDashboardEngine } from './render/dashboard-engine.js';
export type {
  DashboardEngine,
  CreateDashboardEngineOptions,
} from './render/dashboard-engine.js';

// --- Single-project model (no workspace registry) ----------------------------
export { singleProjectFromDataRepo } from './model/single-project.js';
export type {
  SingleProjectModel,
  SingleProjectInput,
  SingleProjectAccess,
  SingleProjectStatus,
} from './model/single-project.js';

// --- Server (the locally-served dashboard) -----------------------------------
export { serve } from './server/serve.js';
export type {
  ServedDashboard,
  ServeOptions,
  ServerBinding,
  ServerWiring,
  DispatchResult,
  DispatchMeta,
} from './server/serve.js';
export {
  DEFAULT_DASHBOARD_PORT,
  DEFAULT_PROBE_HOST,
  DEFAULT_MAX_PORT_PROBES,
  findFreePort,
  isPortFree,
} from './server/port.js';
export type { FindFreePortOptions } from './server/port.js';
export {
  createSessionAccess,
  localUrl,
  LOOPBACK_HOST,
  LAN_HOST,
  DEFAULT_SESSION_TOKEN_BYTES,
  MIN_FIXED_TOKEN_LENGTH,
} from './server/access.js';
export type {
  SessionAccess,
  DashboardAccessMode,
  CreateSessionAccessOptions,
} from './server/access.js';

// --- Console (PTY ↔ wterm relay) ---------------------------------------------
export { childProcessSpawner, isTerminalPtyStatus } from './console/pty.js';
export type { PtyHandle, PtySpawner, PtySpawnOptions, PtyStatus } from './console/pty.js';
export { createRelay, isTerminalConsoleStatus } from './console/relay.js';
export type { StreamedConsoleSession, ConsoleStatus, RelaySocket } from './console/relay.js';
export { mountWtermClient, encodeResizeFrame } from './console/wterm-client/index.js';
export type { WTermClient, WTermTerminal, WebSocketLike } from './console/wterm-client/index.js';

// --- Command (the `0 ui` verb) -----------------------------------------------
export { runUiCommand } from './command/ui-command.js';
export type { UiCommandArgs, UiCommandDeps, UiCommandResult, HostedUiOptions } from './command/ui-command.js';
export { openBrowser, isHeadless, isOpenableUrl } from './command/open-browser.js';

// =============================================================================
// Backward-compat surface (the original pre-alpha stub). Kept so existing importers
// of @ever-zero/plugin-ui keep compiling. Prefer the typed model above for new code.
// =============================================================================

/**
 * @deprecated Pre-alpha shape. Use {@link ProjectRegistryEntry} from the workspace model — it
 * carries the typed `dataRepo` pointer (project ↔ repo) and inferred setup.
 */
export interface ProjectRef {
  name: string;
  /** Pointer to the project's OWN data repo (project ↔ repo). */
  repo: string;
  /** Setup inferred at import (README / metadata) or chosen in the wizard. */
  setup?: Record<string, unknown>;
  /** Deploy target id (e.g. "vercel", "cloudflare", "node"). */
  deploy?: string;
}

/** @deprecated Use {@link WorkspaceRole}. */
export type Role = 'owner' | 'admin' | 'member';

/** @deprecated Pre-alpha shape. Use {@link TeamConfig} from the workspace model. */
export interface WorkspaceTeam {
  name: string;
  members: { handle: string; role: Role }[];
}

/** @deprecated Pre-alpha shape. Use {@link WorkspaceModel} (the validated registry model). */
export interface Workspace {
  /** One team locally; one-app.ever.co layers many teams on top. */
  team: WorkspaceTeam;
  projects: ProjectRef[];
}

/** Package version marker (pre-alpha). */
export const VERSION = '0.0.0';
