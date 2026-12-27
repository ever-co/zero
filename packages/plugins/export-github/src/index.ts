/**
 * @ever-zero/export-github — OPT-IN export adapter for GitHub Models (046-export-adapters).
 *
 * Role: register a GitHub Models MaterializationTarget (the adapter) into the accumulating ExportAdapterRef
 * registry so the resolved 037 provider + a future 0 export github can DISCOVER it by id. Export is
 * ONE-WAY, OPT-IN, NEVER a default: with no target named, this plugin is dormant and 037s engine is
 * never entered. It modifies neither @ever-zero/core/@ever-zero/kernel/@ever-zero/runtime nor apps/cli — it consumes
 * the 037 seam and the export-core toolkit. The framework name "GitHub Models" appears ONLY inside this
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
import { githubAdapter, githubInfo } from "./adapter.js";

export {
  githubAdapter,
  githubInfo,
  githubObserve,
  reportGithubFidelity,
} from "./adapter.js";
export { githubFidelity } from "./fidelity.js";
export {
  declareGithubManifest,
  GITHUB_PROMPT_PATH,
  GITHUB_INSTRUCTIONS_PATH,
} from "./manifest.js";
export { githubValidate } from "./validator.js";

/**
 * The GitHub Models endpoint token the emitted prompt/config + the opt-in publish leg reference — BY
 * NAME, never as a value (FR-012, Principle 9). It is reserved for the opt-in PUBLISH leg only;
 * `0 export` itself is creds-free (the package.json `ever.needs.secrets` is empty; the name lives
 * under `ever.publish.secrets`).
 */
export const GITHUB_MODELS_TOKEN_NAME = "GITHUB_TOKEN";

/**
 * The single-adapter ExportAdapterRegistry this plugin contributes against ExportAdapterRef. The
 * registry is ACCUMULATING (Principle 8/9): when several @ever-zero/export-* plugins are installed the
 * kernel merges their entries; each answers get(id) only for its own id, honestly undefined else.
 */
export const githubRegistry: ExportAdapterRegistry = {
  list(): readonly ExportAdapterInfo[] {
    return [githubInfo];
  },
  get(target: ExportTargetId): ExportAdapter | undefined {
    return target === "github" ? githubAdapter : undefined;
  },
};

export default definePlugin({
  name: "@ever-zero/export-github",
  provides: [{ ref: ExportAdapterRef, impl: githubRegistry }],
});
