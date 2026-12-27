/**
 * @ever-zero/plugin-opengap — OPT-IN OpenGap-standard recognition plugin (045-opengap-recognition).
 *
 * The integration-plugin twin of `@ever-zero/deploy-vercel`: it teaches Ever Zero to recognize and run agents
 * authored to the EXTERNAL OpenGap open standard (git-native `agent.yaml`/`SOUL.md`/`skills/`/
 * `memory/`/`hooks/`/`workflows/`/`compliance/`) AS-IS — NO file moved, NO code required — behind the
 * existing native seams (036 layout recognition, 037 generation, 039 risk tiers, the policy gate). It
 * NEVER vendors, forks, or imports GitAgent's source; it is OFF by default (the native `.ever/` path
 * stays the default) and adds nothing to a project that does not select it (FR-001, CON-001, P8/P9).
 *
 * The public surface re-exported here is stable — downstream units import from `@ever-zero/plugin-opengap`:
 * the plugin object, the least-privilege needs, the read-only recognizer/bridge/compliance/materialize
 * functions, the per-concept recognizers, the opt-in selection matcher, the ever.yml `opengap:` block
 * validator (+ vendored schema), and the vendored contract types (the docs/specs copy is authoritative).
 */

// --- the plugin object (default export, like @ever-zero/deploy-vercel) ------------------------------
export { openGapPlugin } from "./plugin.js";
import { openGapPlugin } from "./plugin.js";
export default openGapPlugin;

// --- least-privilege capability (P9) -----------------------------------------------------------
export { OPENGAP_NEEDS } from "./needs.js";
export { openGapPluginCapability } from "./contract.js";

// --- the recognizer surface (plain functions the host/CLI consumes) ----------------------------
export { isOpenGapRepo, openGapDetectionEvent, OPENGAP_DETECTION_EVENT } from "./detect.js";
export type { DetectionSignal, OpenGapDetectionEvent } from "./detect.js";
export { convention, recognize } from "./convention.js";
export { readManifest, bridgeSelection } from "./agent-yaml.js";
export { toRiskTier, mapComplianceTier } from "./compliance.js";
export {
  deterministicTarget,
  openGapMaterializationEvent,
  OPENGAP_MATERIALIZATION_EVENT,
} from "./materialize-target.js";
export type { MaterializationOutcome, OpenGapMaterializationEvent } from "./materialize-target.js";
export {
  supportRecord,
  observabilitySink,
  openGapRecognitionEvent,
  OPENGAP_OBSERVABILITY_SINK,
  OPENGAP_RECOGNITION_EVENT,
} from "./support.js";
export type { SupportRecord, OpenGapRecognitionEvent } from "./support.js";

// --- opt-in selection matcher + the ever.yml `opengap:` block validator (+ vendored schema) ----
export { isOpenGapSelected, OPENGAP_NAME_TOKENS } from "./select.js";
export { validateOpenGapConfigBlock, openGapConfigSchemaJson } from "./config-schema.js";
export type { ConfigValidationResult } from "./config-schema.js";

// --- per-concept recognizers -------------------------------------------------------------------
export { recognizeInstructions } from "./concepts/instructions.js";
export { recognizeSkills } from "./concepts/skills.js";
export { recognizeMemory } from "./concepts/memory.js";
export { recognizeKnowledge } from "./concepts/knowledge.js";
export { recognizeTools } from "./concepts/tools.js";
export { recognizeAgents } from "./concepts/agents.js";
export { recognizeHooks } from "./concepts/hooks.js";
export { recognizeWorkflows } from "./concepts/workflows.js";

// --- the vendored contract types (docs/specs copy is AUTHORITATIVE; see ./contract.ts) ----------
export type {
  // RECONCILED to the real @ever-zero/core 039 types (Divergence 1) — re-exported from one place
  RiskTier,
  GovernancePosture,
  // the in-plugin convention (Divergence 2)
  OpenGapConventionId,
  ConceptStrategy,
  ConceptMapping,
  OpenGapConvention,
  // agent.yaml facts
  FieldDisposition,
  OpenGapModelSpec,
  OpenGapManifest,
  // compliance
  OpenGapCompliance,
  ToRiskTier,
  SelectPosture,
  DeclarativeSelectionFragment,
  BridgeSelection,
  // hooks
  OpenGapHookEvent,
  HookBridge,
  // report
  ConceptStatus,
  PartialItem,
  RecognitionReport,
  // recognizer + run modes
  RunMode,
  OpenGapRecognizer,
  RunRecognizedAgent,
  // ever.yml config + capability + plugin
  OpenGapPluginConfig,
  OpenGapPluginCapability,
  OpenGapPlugin,
} from "./contract.js";
