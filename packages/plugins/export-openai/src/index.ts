/**
 * @ever-zero/export-openai — OPT-IN export adapter for OpenAI Agents SDK (046-export-adapters).
 *
 * Role: register a OpenAI Agents SDK MaterializationTarget (the adapter) into the accumulating ExportAdapterRef
 * registry so the resolved 037 provider + a future 0 export openai can DISCOVER it by id. Export is
 * ONE-WAY, OPT-IN, NEVER a default: with no target named, this plugin is dormant and 037s engine is
 * never entered. It modifies neither @ever-zero/core/@ever-zero/kernel/@ever-zero/runtime nor apps/cli — it consumes
 * the 037 seam and the export-core toolkit. The framework name "OpenAI Agents SDK" appears ONLY inside this
 * package (the integration-plugin phrasing exception).
 *
 * FR/CON: FR-001 (named scope), FR-002 (declares its manifest), FR-009 (honest fidelity),
 *   NFR-004 (owns no engine), NFR-005 (no vendor edge crosses @ever-zero/core).
 */

import { definePlugin } from "@ever-zero/plugin";
import {
  ExportAdapterRef,
  type ExportAdapter,
  type ExportAdapterInfo,
  type ExportAdapterRegistry,
  type ExportTargetId,
} from "@ever-zero/export-core";
import { openaiAdapter, openaiInfo } from "./adapter.js";

export {
  openaiAdapter,
  openaiInfo,
  openaiObserve,
  reportOpenaiFidelity,
} from "./adapter.js";
export { openaiFidelity } from "./fidelity.js";
export { declareOpenaiManifest, OPENAI_PROMPT_PATH } from "./manifest.js";
export { openaiValidate } from "./validator.js";
export { toolAiDescriptors, openaiToolPath, OPENAI_AGENT_ENTRY_PATH } from "./tools-ai.js";
export { renderAgentEntry } from "./templates/agent-entry.js";
export type { AgentEntryTemplateInput } from "./templates/agent-entry.js";

/**
 * The OpenAI provider key the emitted Agents-SDK artifact references — BY NAME, never as a value
 * (FR-012, Principle 9). It is reserved for the opt-in PUBLISH leg only; `0 export` itself is
 * creds-free (the package.json `ever.needs.secrets` is empty; the name lives under `ever.publish`).
 */
export const OPENAI_API_KEY_NAME = "OPENAI_API_KEY";

/**
 * The single-adapter ExportAdapterRegistry this plugin contributes against ExportAdapterRef. The
 * registry is ACCUMULATING (Principle 8/9): when several @ever-zero/export-* plugins are installed the
 * kernel merges their entries; each answers get(id) only for its own id, honestly undefined else.
 */
export const openaiRegistry: ExportAdapterRegistry = {
  list(): readonly ExportAdapterInfo[] {
    return [openaiInfo];
  },
  get(target: ExportTargetId): ExportAdapter | undefined {
    return target === "openai" ? openaiAdapter : undefined;
  },
};

export default definePlugin({
  name: "@ever-zero/export-openai",
  provides: [{ ref: ExportAdapterRef, impl: openaiRegistry }],
});
