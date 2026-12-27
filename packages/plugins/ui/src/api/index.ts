/**
 * `@ever-zero/plugin-ui/api` — the platform-facing contract subpath (spec 048 FR-025/FR-027/FR-029;
 * precedent: the existing `'./solid'` / `'./react'` / `'./theme'` / `'./client'` exports).
 *
 * A host (e.g. the hosted SaaS) imports THIS module instead of scraping HTML: the `RenderedView`
 * IR types, the fail-closed `parseRenderedView` validator + its `serializeView` dual, the JSON
 * endpoint shapes (`UI_API_PREFIX`, `ApiEnvelope`, `PagesResponse`, `SurfacesResponse`), the page
 * registry types (so its own contributions type-check), and the `AuthorizationPort` seam — closing
 * the local-UI ↔ platform parity loop over ONE shared IR (Principle 7: one source, every
 * audience). Dependency-free (NFR-004): everything here is this package's own code.
 */

// --- The IR + its validator/serialiser (FR-027/FR-029) ------------------------
export { parseRenderedView, serializeView, UI_API_VERSION } from '../validate/parse-rendered-view.js';
export type {
  ApiEnvelope,
  ViewParseIssue,
  ViewParseResult,
  // Contract-named aliases (ui-json-api.ts spells them ParseResult/ParseIssue).
  ParseIssue,
  ParseResult,
} from '../validate/parse-rendered-view.js';
export { RenderTier } from '../render/render-dashboard.js';
export type { RenderedView } from '../render/render-dashboard.js';
export {
  CATALOG,
  NODE_KINDS,
  MASKED_VALUE_PLACEHOLDER,
  assertNoIframe,
  isNodeKind,
  childNodesOf,
  walkNodes,
} from '../render/kit/catalog.js';
export type { DashboardNode, NodeKind, NodeValue, DashboardCatalog } from '../render/kit/catalog.js';

// --- The JSON HTTP endpoint shapes (FR-017..FR-026) ----------------------------
export {
  UI_API_ROOT,
  UI_API_PREFIX,
  UI_API_ENDPOINTS,
  JSON_CONTENT_TYPE,
  handleApiRequest,
  apiError,
} from '../server/api.js';
export type {
  PagesResponse,
  ViewResponse,
  SurfacesResponse,
  ApiErrorBody,
  ApiErrorCode,
  ApiResponse,
  ApiRequestDeps,
  ApiCorsConfig,
} from '../server/api.js';

// --- The page-registry types (FR-025 — a host's contributions type-check) ------
export {
  BUILT_IN_PLUGIN,
  DuplicatePageError,
  createPageRegistry,
  foldContributions,
} from '../render/page-registry.js';
export type {
  DashboardPage,
  DashboardPageRegistry,
  PageRoute,
  PageTier,
  PageContext,
  PageProviderRef,
  PageMatch,
  RegisteredPage,
  UiSurfaceContribution,
  DuplicatePageReason,
  RejectedContributionPage,
  FoldResult,
} from '../render/page-registry.js';

// --- The authorization seam (FR-028/FR-031) ------------------------------------
export {
  ALLOW_ALL_SCOPE,
  allowAllAuthorizationPort,
  pageAllowed,
  projectAllowed,
  matchAllowed,
  scopeEntries,
  scopeWorkspaceProjects,
} from '../server/authorize.js';
export type { AuthorizationPort, AuthorizationRequest, ViewerScope } from '../server/authorize.js';
