/**
 * @ever-zero/export-cursor — OPT-IN export adapter for Cursor (046-export-adapters).
 *
 * Role: register a Cursor MaterializationTarget (the adapter) into the accumulating ExportAdapterRef
 * registry so the resolved 037 provider + a future 0 export cursor can DISCOVER it by id. Export is
 * ONE-WAY, OPT-IN, NEVER a default: with no target named, this plugin is dormant and 037s engine is
 * never entered. It modifies neither @ever-zero/core/@ever-zero/kernel/@ever-zero/runtime nor apps/cli — it consumes
 * the 037 seam and the export-core toolkit. The framework name "Cursor" appears ONLY inside this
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
import { cursorAdapter, cursorInfo } from "./adapter.js";

export {
  cursorAdapter,
  cursorInfo,
  cursorObserve,
  reportCursorFidelity,
} from "./adapter.js";
export { cursorFidelity } from "./fidelity.js";
export {
  declareCursorManifest,
  CURSOR_PROMPT_PATH,
  CURSOR_INSTRUCTIONS_PATH,
} from "./manifest.js";
export { cursorValidate } from "./validator.js";

/**
 * The single-adapter ExportAdapterRegistry this plugin contributes against ExportAdapterRef. The
 * registry is ACCUMULATING (Principle 8/9): when several @ever-zero/export-* plugins are installed the
 * kernel merges their entries; each answers get(id) only for its own id, honestly undefined else.
 */
export const cursorRegistry: ExportAdapterRegistry = {
  list(): readonly ExportAdapterInfo[] {
    return [cursorInfo];
  },
  get(target: ExportTargetId): ExportAdapter | undefined {
    return target === "cursor" ? cursorAdapter : undefined;
  },
};

export default definePlugin({
  name: "@ever-zero/export-cursor",
  provides: [{ ref: ExportAdapterRef, impl: cursorRegistry }],
});
