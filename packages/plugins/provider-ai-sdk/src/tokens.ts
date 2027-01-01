/**
 * @ever-zero/provider-ai-sdk · tokens.ts — re-export the AgentProvider ref this adapter answers,
 * and pull in the vendor-free contract TYPES from @ever-zero/core (FR-002, data-model §1).
 *
 * This is the ONLY seam the adapter binds: `AgentProviderRef` selects exactly one
 * AgentProvider per environment (§32 / §75.3). Downstream modules type-check against the
 * core contract — never against an AI SDK / AI Gateway type — so no vendor type leaks across
 * the public signature (FR-002, Constitution Principle 8).
 *
 * NOTE: the model is a swappable FIELD (`GenOpts.model: ModelRef`), never part of this
 * contract; the token/package/capability names carry no "model" (FR-014).
 */

// The token (value) the kernel resolves this plugin against. EXACTLY ONE wins (§32).
export { AgentProviderRef } from "@ever-zero/core";

// The vendor-free contract + result types every internal module builds on (no vendor edge).
export type {
  AgentProvider,
  GenOpts,
  Prompt,
  StructuredPrompt,
  Output,
  OutputPayload,
  Delta,
  PlanNode,
  ModelRef,
  StandardSchema,
  StandardSchemaV1,
  ProviderRef,
} from "@ever-zero/core";

// --- The agentic-primitives contract this runner EXECUTES (027-agentic-primitives) -------------
//
// These shapes are owned by @ever-zero/core (`src/agentic/*`): the render-time Agent's three optional,
// gated primitives — Skills (progressive disclosure), Memory (the memory-tool interface), and the
// budgeted Tool loop — plus the §58 gate hook. The runner consumes them as TYPES only; the loop
// that EXECUTES them (the AI SDK 7 `generateText`/`streamText` + `stopWhen` tool loop — the same one
// ai@7's `ToolLoopAgent` class wraps, driven here via the functional API) lives in THIS package
// (tool-loop.ts / memory-tool.ts / skills-loader.ts) with the single vendor edge. No vendor type
// leaks across the core seam (FR-016, CON-001, Principle 8).
export type {
  // Skills (§16b.1)
  SkillRef,
  SkillManifest,
  SkillBody,
  BundledResource,
  DisclosureLevel,
  // Memory (§16b.2)
  MemoryStore,
  MemoryBackend,
  MemoryOp,
  // Tools (§16b.3)
  ToolDef,
  ToolSet as CoreToolSet,
  ToolSource,
  // Loop / budget / prepareStep (§16b.3, §9.1)
  ToolLoop,
  LoopOpts,
  StopCondition,
  StepContext,
  StepDirective,
  PrepareStep,
  // Gate (§58)
  PolicyGateHook,
  PrimitiveAccess,
  GateDecision,
} from "@ever-zero/core";

// Agentic runtime helpers (pure, vendor-free) the runner reuses from the core contract.
export {
  isStopTool,
  validateSkillManifest,
  isValidSkillName,
  isValidSkillDescription,
  stepCountIs as coreStepCountIs,
  hasToolCall as coreHasToolCall,
  isLoopFinished as coreIsLoopFinished,
  defaultStopCondition,
  DEFAULT_STEP_COUNT,
  MEMORY_ROLE,
  ALLOW_ALL_GATE,
} from "@ever-zero/core";
