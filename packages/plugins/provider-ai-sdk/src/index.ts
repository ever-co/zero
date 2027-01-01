/**
 * @ever-zero/provider-ai-sdk — the default AgentProvider, backed by the Vercel AI SDK v7
 * (+ AI Gateway, hosted-first). It implements the vendor-free `AgentProvider` contract owned by
 * @ever-zero/core (generate/stream), routes hosted-first through the AI Gateway, and ends in a
 * validated structured Output (`Output.object` + Zod) that is the json-render UI plan / IR.
 *
 * This package is the ONLY place `ai` (the Vercel AI SDK) is imported — @ever-zero/core carries no
 * vendor edge (§34, §43 Listing 15; FR-002, Constitution Principle 8). Future siblings under
 * packages/plugins: provider-ai-langchain, provider-ai-claude, provider-ai-open-ai (§34).
 *
 * The default export is the `definePlugin(...)` value the kernel loads; the named exports expose
 * the Agent + its typed surface for hosts and tests.
 */

import { plugin } from "./plugin.js";

// The plugin value the kernel discovers + loads (provides the AgentProvider token; FR-001).
export default plugin;

// --- The Agent + its boot surface ---
export { plugin, agentProvider, agentDepsFromContext, maybeOfflineDepsFromContext, declaredNeeds, resolveAgentBlock, PLUGIN_NAME, GATEWAY_HOST } from "./plugin.js";
export type { AgentBootContext } from "./plugin.js";
export { AiSdkAgent, defaultRepairPrompt } from "./agent.js";
export { createPagePlanner } from "./page-planner.js";
export type { AgentDeps } from "./agent.js";
export type { ModelWindow } from "./model-window.js";

// --- Creds-free OFFLINE provider (deterministic, schema-valid dev output) + the selector ---------
// When NO gateway credential is present the kernel-bound Agent (MaybeOfflineAgent) delegates to the
// deterministic OfflineAgent so `0`, the examples, and the console run end-to-end CREDS-FREE; when a
// credential IS present the real AI SDK path (AiSdkAgent) is used UNCHANGED. Strictly additive.
export {
  OfflineAgent,
  synthesizeOfflinePlan,
  fillFromIssues,
  OFFLINE_NOTICE,
  OFFLINE_PROVENANCE_SOURCE,
  DEFAULT_OFFLINE_FILL_ATTEMPTS,
} from "./offline.js";
export type { OfflineAgentDeps } from "./offline.js";
export { MaybeOfflineAgent } from "./maybe-offline.js";
export type { MaybeOfflineDeps, AgentMode } from "./maybe-offline.js";

// --- Config / secrets surface (declarative selection; secret-by-name) ---
export {
  parseAgentConfig,
  AgentConfigSchema,
  modelChain,
  modelFieldToString,
  DEFAULT_REPAIR_POLICY,
  PROVIDER_ID,
} from "./config.js";
export type { AgentConfig, ModelField, GatewayRouting, RepairPolicy, RawAgentConfig } from "./config.js";
export { needsFor, resolveGatewayKey, assertNoInlineSecret } from "./secrets.js";
export type { SecretHandle, AgentNeeds } from "./secrets.js";

// --- Gateway routing / failover + the surfaced error ---
// `resolveCustomGateway` is the additive seam sibling AI-provider plugins reuse to route the SAME
// AiSdkAgent through a custom OpenAI/gateway-compatible endpoint (OpenRouter / local / direct vendor)
// without re-importing `ai` — the single vendor edge stays here (Principle 8).
export {
  resolveGateway,
  resolveCustomGateway,
  resolveOpenAICompatibleGateway,
  resolveAnthropicGateway,
  withFailover,
  AgentError,
  isAbortError,
} from "./gateway.js";
export type { ResolvedGateway, AgentErrorCode, CustomGatewayOptions, GatewayProtocol } from "./gateway.js";

// --- Structured Output + validate/repair ---
export { outputSpecFor, makeStructuredOutput } from "./output.js";
export type { StructuredOutput } from "./output.js";
export { validateOrRepair, validateOnce, ISSUE_SUMMARY_LIMIT } from "./validate.js";
export type { ValidateOutcome, ValidationIssue, ValidateEvents } from "./validate.js";

// --- Render-time agentic primitives: the budgeted tool-loop runner (027-agentic-primitives) -------
// The render Agent runs a budgeted multi-step tool loop driven by the FUNCTIONAL AI SDK 7
// `generateText`/`streamText` + `stopWhen` / `prepareStep` API (the same loop ai@7's `ToolLoopAgent`
// class wraps, but we never instantiate that class — the functional form keeps vendor types internal,
// Principle 8). It surfaces Skills + Memory + Tools from GenOpts (§16b). Skills load by three-level
// progressive disclosure; Memory is the Anthropic memory-tool interface backed by an unstorage driver;
// every tool/skill/memory access clears the §58 gate before execution (FR-014, FR-021).
export {
  buildToolSet,
  buildAgenticToolSet,
  stopAfter,
  toAiStopWhen,
  toAiPrepareStep,
  DEFAULT_MAX_STEPS,
} from "./tool-loop.js";
export type { LoopEvent, PrepareStepResultModel } from "./tool-loop.js";
export {
  unstorageMemoryStore,
  fsMemoryStore,
  defaultMemoryStore,
  resolveMemoryStore,
  buildMemoryTools,
  MEMORY_ROOT,
  DEFAULT_MEMORY_DRIVER,
  MEMORY_TOOL_NAMES,
} from "./memory-tool.js";
export type { UnstorageLike, FsMemoryStoreOptions } from "./memory-tool.js";
export { scopedMemoryProvider } from "./scoped-memory.js";
export type { MemoryScope, MemoryDriver, ScopedMemoryProvider } from "./scoped-memory.js";
export { openMemoryProvider } from "./memory-providers.js";
export type { MemoryProviderOptions } from "./memory-providers.js";
export {
  skillMetadata,
  frameSkillsForPrompt,
  activateSkill,
  openBundled,
} from "./skills-loader.js";
export type {
  SkillMetadataLine,
  ActivateResult,
  SkillActivated,
  SkillGateDenied,
  OpenBundledResult,
  BundledOpened,
} from "./skills-loader.js";

// --- Streaming (partial-object parse-and-heal) + trace subtree ---
export { partialChunk, loopEventToChunk, chunkToDelta, toCoreOutput } from "./stream.js";
export type { StreamChunk } from "./stream.js";
export { startAgentSpan, NOOP_SPAN } from "./trace.js";
export {
  OtlpSpanExporter,
  agentSpanOpenerFromEnv,
  defaultAgentSpanOpener,
  otlpHeaders,
  otlpSpan,
  otlpTracesUrl,
  resetDefaultAgentSpanOpener,
} from "./otlp-span.js";
export type { AgentSpanOpener, OtlpFetch, OtlpSpanExporterOptions } from "./otlp-span.js";
export type { SpanSink, AgentGenerateAttributes, AgentGenerateContext, AgentGenerateEvent } from "./trace.js";

// --- Safety (data-not-instructions) + request normalization ---
export { frameGroundingAsData, frameToolResultAsData, collectProvenance } from "./safety.js";
export type { GroundedContext, GroundedFact, Provenance } from "./safety.js";
export { toAgentTurn, turnModelString } from "./request.js";
export type { AgentTurn, AgentTool, TraceContext } from "./request.js";

// --- The token this plugin answers (re-exported for hosts/tests) ---
export { AgentProviderRef } from "./tokens.js";

/** Package version marker (pre-alpha). */
export const VERSION = "0.0.0";
