/**
 * @ever-zero/kit-html — the default render kit: the json-render-style IR + Zod catalog, the inert-HTML
 * renderer (no iframes on the human surface; Solid-island hook points), the pre-compile policy gate
 * (profiles + banned-pattern static check + allowlists + budgets + SRI) NOW EXTENDED with the
 * placement axis, and the output-mode lowering seam (site / app / mobile).
 *
 * Layering (§58 "the two layers", §72.4):
 *   - Layer 1 — RenderEngine: catalog + JSON IR + streaming/validation/projection (RenderEngineRef).
 *   - Layer 2 — Renderer: lowers the one IR to inert HTML + island hook points (kit-html default).
 *   - Policy gate (016): the pre-compile guard — NOTHING reaches the Transformer until it passes.
 *   - Output modes (018): site/app/mobile lowering as interfaces + a default registry.
 *
 * v2 hooks this kit hosts (each reused by a sibling runtime/plugin):
 *   - Placement axis (026-client-execution-tier): the policy gate ALSO decides PLACEMENT. After the
 *     gate clears a `GatePass`, `createPlacementDecider().decide(...)` picks WHERE cleared output
 *     runs among server-edge (default) → server-sandbox (Firecracker microVM) → governed client tier
 *     (Worker → QuickJS-WASM/SES; opt-in + detected). Profiles gain `clientExecution` (default
 *     'deny') + `allowedExecutionProfiles`. See ./policy/placement.
 *   - MCP-Apps projection (025-mcp-apps-projection): `projectMcpApp(...)` lowers the SAME plan to an
 *     MCP Apps `ui://` resource (`text/html;profile=mcp-app`) for agent HOSTS, deriving `_meta.ui`
 *     CSP/permissions from grounded data. The no-iframe rule is SCOPED to the human projection — the
 *     agent bundle is inert and a FOREIGN host frames it in its own sandbox (§9.4 *Scope*). The full
 *     ProtocolPoint plugin is @ever-zero/proto-mcp-apps; it reuses this hook. See ./projection/mcp-apps.
 *   - Self-healing codegen loop (029-self-healing-codegen): `createHealController(...)` is the
 *     render-side bounded retry loop — re-prompt the model with the EXACT compile/validate/load
 *     error, escalate, and on exhaustion fall back to the kit's safe constrained-DSL/Tier-2 template
 *     (never broken code). See ./engine/heal.
 *
 * The plugin is authored against @ever-zero/plugin (`definePlugin`) and binds to the REAL foundation
 * tokens (RenderEngineRef provider, RenderKitPoint extension point). See ./plugin.
 *
 * See Ever_Framework_Design.pdf §58/§58.1/§58.2/§60/§61/§72.4/§75/§36/§9.3/§9.4; docs/specs/004-render-ir,
 * 016-policy-gate, 018-output-modes, 025-mcp-apps-projection, 026-client-execution-tier,
 * 029-self-healing-codegen.
 */

// --- Plugin entry (the default export-equivalent for kernel discovery) -------
export {
  createKitHtmlEngine,
  createKitHtmlPlugin,
  kitHtmlPlugin,
  type KitHtmlBoundEngine,
  type KitHtmlLogger,
  type KitHtmlPluginOptions,
} from "./plugin/kit-html-plugin.js";

// --- Catalog authoring (Layer 1: the closed typed component set) -------------
export { defineCatalog, CatalogError } from "./catalog/define-catalog.js";
export { buildGuardrail } from "./catalog/prompt.js";
export { defaultCatalog } from "./catalog/default-catalog.js";
export { getComponentDef, isOnCatalog } from "./catalog/catalog.js";
export type {
  A11yContract,
  ActionDef,
  Catalog,
  CatalogSpec,
  ComponentDef,
  GenerationGuardrail,
} from "./catalog/catalog.js";

// --- The JSON IR (plain-JSON, framework-agnostic) ----------------------------
export {
  hasInteractivity,
  isUINode,
  isUIPlan,
  walk,
} from "./ir/ir-types.js";
export type {
  Audience,
  AudienceProjection,
  DataBinding,
  InteractivityMark,
  UINode,
  UIPlan,
} from "./ir/ir-types.js";
export { nodeFromCore, planFromCore } from "./ir/from-core.js";

// --- Layer 1 engine: validate / stream / repair / project --------------------
export {
  asCoreRenderEngine,
  createCatalogIrSchema,
  createRenderEngine,
  type KitRenderEngine,
} from "./engine/render-engine.js";
export { validatePlan, validatePlanAsync, type ValidationResult } from "./engine/validate.js";
export { repairOrFallback, safeTemplate } from "./engine/repair.js";
export { streamPlan } from "./engine/stream.js";
export { project, projectJson, projectMarkdown, createProjector } from "./engine/project.js";

// --- Self-healing Tier-3 codegen loop (029): the render-side heal hook -------
export {
  buildValidateError,
  buildRepromptFeedback,
  createHealController,
  createKitFallbackSeam,
  isRepromptable,
  modelVersionString,
  paramsForAttempt,
  withReprompt,
  DEFAULT_REPROMPT_DETAIL_CAP,
} from "./engine/heal.js";
// The declarative heal-policy loader (029 T029): `ever.yml` heal block → EscalationPolicy + bound.
export {
  loadHealPolicy,
  DEFAULT_HEAL_POLICY,
  DEFAULT_HEAL_MAX_ATTEMPTS,
  HealPolicyError,
} from "./engine/policy.js";
export type { LoadedHealPolicy, BudgetBinding } from "./engine/policy.js";
export type {
  CacheKey,
  CacheSeam,
  CompileError,
  EscalationPolicy,
  ExhaustReason,
  FailureStage,
  FallbackSeam,
  GateOutcome,
  GenerationParams,
  HealContext,
  HealController,
  HealControllerDeps,
  HealEvent,
  HealOutcome,
  HealedArtifact,
  KitFallbackSeamOptions,
  LoadOutcome,
  ModelRef as HealModelRef,
  PolicyGateSeam,
  PolicyRejectReason,
  Position,
  RegenerateSeam,
  RepromptFeedback,
  RequestBudgetHandle,
  RetryBudget,
  SafeFallback,
  SafetyProfileRef,
  SandboxSeam,
  SourceSpan,
  Tier3Intent,
  TranspileResult,
  TranspileSeam,
} from "./engine/heal.js";

// --- MCP Apps (SEP-1865) agent projection (025): the IR → ui:// lowering hook
export {
  CspDerivationError,
  MCP_APP_MIME,
  decideVisibility,
  deriveCsp,
  projectMcpApp,
  wireTools,
} from "./projection/mcp-apps.js";
export type {
  CspAllowLists,
  GroundingContext as McpGroundingContext,
  McpAppMime,
  McpAppsProjectionInput,
  Permission as McpPermission,
  Tool as McpTool,
  ToolNature,
  ToolUiWiring,
  UiMeta,
  UiResource,
  UiUri,
  Visibility,
  VisibilityDecision,
} from "./projection/mcp-apps.js";

// --- Layer 2 renderer: inert HTML + island hook points -----------------------
export {
  createAppIslandsRendererPlugin,
  createRenderer,
  createSiteRendererPlugin,
  synthesizeIslandModuleId,
  ISLAND_MODULE_PREFIX,
  type KitRenderer,
} from "./renderer/renderer.js";
export {
  planNeedsHydration,
  renderHtml,
  DEFAULT_TEMPLATES,
  type RenderHtmlOptions,
  type RenderHtmlResult,
  type ComponentTemplate,
  type TemplateContext,
  type EncapsulationMode,
} from "./renderer/render-html.js";
// Inert render-status INDICATORS: the budget-out "simplified view" badge (029
// #3, Decision A) + the partial-fail "still-generating" animated-`0` mark (030, Decision B). Both are
// config-gated + disable-able + replaceable, and pure inert HTML/CSS/SVG (no script, no iframe).
export {
  renderSimplifiedIndicator,
  renderGeneratingIndicator,
  DEFAULT_SIMPLIFIED_LABEL,
  DEFAULT_GENERATING_LABEL,
  type SimplifiedIndicatorConfig,
  type GeneratingIndicatorConfig,
  type RenderDegradationKind,
} from "./renderer/indicators.js";
export { escapeAttr, escapeHtml, safeHref } from "./renderer/escape.js";
export { kitVersion, type KitAssets, type KitVersion } from "./renderer/kit-assets.js";

// --- Concrete RenderKit lowering (§58/025): the no-iframe lowering reusers delegate to -----------
// Exposes BOTH lowering producers the kit owns (CON-001): the full no-iframe render AND the day-0 /
// bare-kit inert-DATA escape hatch (residual 025) — so a reuser delegates, never re-implements.
export {
  createRenderKit,
  renderInertDataFallback,
  KIT_HTML_UI_BRIDGE_BOOT,
  KIT_HTML_INERT_PLAN_ID,
  type CreateRenderKitOptions,
  type RenderKit,
  type RenderKitLowering,
} from "./kit/render-kit.js";

// --- Output-mode lowering seam (018): site / app / mobile --------------------
export {
  AppSubModeSchema,
  GlobalOutputSchema,
  OutputModeSchema,
  RouteOutputOverrideSchema,
  hydrationFor,
  resolveOutputMode,
} from "./output-mode/output-mode.js";
export type {
  AppSubMode,
  HydrationLevel,
  MaturityStatus,
  OutputMode,
  RouteOutputOverride,
} from "./output-mode/output-mode.js";
export {
  createRendererRegistry,
} from "./output-mode/renderer-plugin.js";
export type {
  IslandRef,
  LowerInput,
  LowerResult,
  NativeShellArtifact,
  RendererPlugin,
  RendererRegistry,
  RendererMaturityEntry,
  ResolvedRoute,
} from "./output-mode/renderer-plugin.js";
// The output-mode RenderEngine adapter (018, FR-010): wire the author `output:` mode into the kit's
// renderer registry so the mode selects the serve-time lowering target, with a safe Q1 fallback.
export {
  createOutputModeRenderEngine,
  createDefaultRendererRegistry,
  lowerWithRegistry,
} from "./output-mode/output-mode-engine.js";
export type {
  KitProjection,
  OutputModeRenderEngine,
  OutputModeRenderEngineOptions,
  UnshippedModeWarning,
} from "./output-mode/output-mode-engine.js";

// --- Policy gate (016): the pre-compile guard --------------------------------
export * from "./policy/index.js";

/** Package version marker (kept for parity with sibling @ever-zero/* packages). */
export const VERSION = "0.0.0";
