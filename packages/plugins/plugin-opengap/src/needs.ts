/**
 * @ever-zero/plugin-opengap — least-privilege declared needs (P9, FR-006, CON-001).
 *
 * The default (`runMode: native`) needs only filesystem READ of the repo root; network + secrets are
 * empty by default and added (by NAME) only for the opt-in legs (extends/dependencies git fetch, the
 * AI materialize path, or `standard-cli`). The plugin NEVER writes the OpenGap files. Mirrors the
 * `ever.needs` block in package.json (the static, parseable manifest the kernel reads).
 */

import { openGapPluginCapability } from "./contract.js";
import type { OpenGapPluginCapability } from "./contract.js";

/** The plugin's least-privilege capability (re-exported from the vendored contract). */
export const OPENGAP_NEEDS: OpenGapPluginCapability = openGapPluginCapability;

export type { OpenGapPluginCapability };
