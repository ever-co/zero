/**
 * `@ever-zero/core` agentic primitives — the render-time Agent's three OPTIONAL, GATED capabilities.
 * @ever-zero/core · packages/core/src/agentic/index.ts
 *
 * Feature 027-agentic-primitives (§16b). Skills (§16b.1), Memory (§16b.2), and Tool-calling
 * (§16b.3) the render Agent gains, plus the `GenOpts` fields that expose them (extended in
 * `../agent/agent-provider.ts`) and the §58 gate hook every access clears.
 *
 * All three are OPTIONAL (a pure deterministic template-fill render uses none — FR-002) and GATED
 * (every access clears §58 — FR-014). Grounding stays a SEPARATE contract (`GroundingProvider`,
 * `../grounding/`): RAG / embeddings are NOT folded into the Agent (FR-003).
 *
 * Vendor-free: this tree imports only the validator-agnostic Standard-Schema interface and core's
 * own types. The runner that EXECUTES the loop / memory tool / skills loader lives in
 * 007-provider-ai-sdk (CON-001).
 */

// --- Skills (§16b.1) ---------------------------------------------------------
export type {
  SkillRef,
  SkillManifest,
  SkillBody,
  BundledResource,
  DisclosureLevel,
  SkillContribution,
  SkillManifestOk,
  SkillManifestError,
  SkillManifestResult,
} from "./skills.js";
export {
  SKILL_NAME_MAX,
  SKILL_DESCRIPTION_MAX,
  SKILL_NAME_PATTERN,
  isValidSkillName,
  isValidSkillDescription,
  validateSkillManifest,
} from "./skills.js";

// --- Memory (§16b.2) ---------------------------------------------------------
export type { MemoryStore, MemoryBackend, MemoryOp, MemoryRole, MemoryScope, MemoryLayout } from "./memory.js";
export {
  MEMORY_ROLE,
  MEMORY_OPS,
  isMemoryOp,
  MEMORY_ROOT,
  DEFAULT_MEMORY_SCOPE,
  memoryKeyPath,
  DEFAULT_MEMORY_LAYOUT,
} from "./memory.js";

// --- Tools (§16b.3) ----------------------------------------------------------
export type { ToolDef, ToolSet, ToolSource, ToolContribution, McpProtocolPin } from "./tools.js";
export {
  isStopTool,
  isExecutableTool,
  isToolDef,
  DEFAULT_MCP_PROTOCOL_REVISION,
  UNRESOLVED_MCP_REVISION,
  readSdkProtocolRevision,
  resolveMcpProtocolRevision,
} from "./tools.js";

// --- Tool loop / budget / prepareStep (§16b.3, §9.1) -------------------------
export type {
  ToolLoop,
  LoopOpts,
  StopCondition,
  PrepareStep,
  StepContext,
  StepDirective,
  ResolvedToolCall,
  RenderCacheKeyMode,
  BudgetExhaustionBehavior,
  RenderTier,
} from "./loop.js";
export {
  stepCountIs,
  hasToolCall,
  isLoopFinished,
  defaultStopCondition,
  DEFAULT_STEP_COUNT,
  isValidStepCount,
  isStopCondition,
  resolveStopCondition,
  toolIoDigest,
  renderCacheKey,
  defaultRenderCacheKeyMode,
  resolveExhaustionBehavior,
  defaultBudgetExhaustionBehavior,
  highestAffordableTier,
  AFFORDABLE_TIER_LADDER,
} from "./loop.js";

// --- The §58 policy-before-execution gate hook (FR-014/FR-021) ---------------
export type { PolicyGateHook, PrimitiveAccess, GateDecision } from "./gate.js";
export { ALLOW_ALL_GATE, ALLOW, deny, isAllowed } from "./gate.js";
