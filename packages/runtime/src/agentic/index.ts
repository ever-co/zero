/**
 * Agentic primitives at render time — Skills, Memory, Tools + the budgeted tool loop (027).
 *
 * Barrel for the runtime side of §16b: making skills/memory/tools available to the Agent at render
 * and running a budgeted (`stopWhen`) tool loop around the resolved AgentProvider, with every
 * access cleared through the §58 gate. The contract shapes mirror @ever-zero/core's agentic seam (M0);
 * the loop RUNNER is the 007 adapter; the catalogs/SKILL.md format are @ever-zero/core/@ever-zero/catalog.
 * Grounding stays a SEPARATE contract — it is not one of these fields (FR-003).
 */

export type {
  SkillManifest,
  DisclosureLevel,
  BundledResource,
  SkillBody,
  SkillRef,
  MemoryStore,
  MemoryBackend,
  ToolSource,
  ToolDef,
  ToolSet,
  StopCondition,
  StepContext,
  StepDirective,
  PrepareStep,
  LoopOpts,
  ModelRef,
  PrimitiveAccess,
  GateDecision,
  PolicyGate,
  AgenticGenOpts,
} from './contracts.js';

export { ALLOW_ALL_GATE, clearGate, denyAllGate, isAllowed } from './gate.js';
export {
  SKILL_NAME_PATTERN,
  SKILL_DESCRIPTION_MAX,
  isValidSkillManifest,
  validateSkillManifest,
  disclosureMetadata,
  activateSkill,
  openBundled,
  type SkillManifestIssue,
} from './skills.js';
export {
  MEMORY_ROLE,
  memoryIsGrounding,
  DEFAULT_MEMORY_BACKEND,
  DEFAULT_MEMORY_PERSISTENCE,
  DEFAULT_MEMORY_AUTHOR,
  DEFAULT_MEMORY_DATA_ROOT,
  createMemoryStore,
  createDataRepoMemoryStore,
  createMemoryStoreForPersistence,
  memoryCommitMessage,
  normalizeMemoryPath,
  memoryRootFromLayout,
  memoryRootsFromLayout,
  memoryBackendFromLayout,
  dataRepoMemoryOptionsForLayout,
  type UnstorageLike,
  type MemoryPersistence,
  type DataRepoMemoryOptions,
  type MemoryCommitChange,
  type MemoryBlobReader,
  type MemoryBlobLister,
} from './memory.js';
export { resolveSkillsRoots, resolveInstructionsPaths } from './layout.js';
export {
  DEFAULT_STEP_BUDGET,
  DEFAULT_STOP,
  stepCountIs,
  hasToolCall,
  isLoopFinished,
  isValidStepCount,
  isStopCondition,
  resolveStopCondition,
} from './stop.js';
export {
  ToolLoop,
  type ModelStep,
  type ModelStepper,
  type LoopTermination,
  type ToolLoopResult,
  type ToolResult,
  type ToolLoopOptions,
  type AccessAuditor,
} from './tool-loop.js';
export {
  assembleAgenticGenOpts,
  needsToolLoop,
  runAgenticRender,
  toolsBySource,
  allToolsHaveKnownSource,
  type AgenticContributions,
  type AgenticRenderConfig,
  type AgenticGovernance,
} from './render-agentic.js';
