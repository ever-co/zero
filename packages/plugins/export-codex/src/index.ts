/**
 * @ever-zero/export-codex — OPT-IN export adapter for Codex (046-export-adapters).
 *
 * Role: register a Codex MaterializationTarget (the adapter) into the accumulating ExportAdapterRef
 * registry so the resolved 037 provider + a future 0 export codex can DISCOVER it by id. Export is
 * ONE-WAY, OPT-IN, NEVER a default: with no target named, this plugin is dormant and 037s engine is
 * never entered. It modifies neither @ever-zero/core/@ever-zero/kernel/@ever-zero/runtime nor apps/cli — it consumes
 * the 037 seam and the export-core toolkit. The framework name "Codex" appears ONLY inside this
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
import { codexAdapter, codexInfo } from "./adapter.js";

export {
  codexAdapter,
  codexInfo,
  codexObserve,
  reportCodexFidelity,
} from "./adapter.js";
export { codexFidelity } from "./fidelity.js";
export {
  declareCodexManifest,
  CODEX_PROMPT_PATH,
  CODEX_INSTRUCTIONS_PATH,
} from "./manifest.js";
export { codexValidate } from "./validator.js";

/**
 * The single-adapter ExportAdapterRegistry this plugin contributes against ExportAdapterRef. The
 * registry is ACCUMULATING (Principle 8/9): when several @ever-zero/export-* plugins are installed the
 * kernel merges their entries; each answers get(id) only for its own id, honestly undefined else.
 */
export const codexRegistry: ExportAdapterRegistry = {
  list(): readonly ExportAdapterInfo[] {
    return [codexInfo];
  },
  get(target: ExportTargetId): ExportAdapter | undefined {
    return target === "codex" ? codexAdapter : undefined;
  },
};

export default definePlugin({
  name: "@ever-zero/export-codex",
  provides: [{ ref: ExportAdapterRef, impl: codexRegistry }],
});
