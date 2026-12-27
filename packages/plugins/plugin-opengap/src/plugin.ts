/**
 * @ever-zero/plugin-opengap — the plugin object (FR-001, FR-007, CON-001, P8/P9).
 *
 * The integration-plugin twin of `@ever-zero/deploy-vercel`. It mints NO new token and NO new extension
 * point (additive; CON-001). Its ONLY real provider registration is
 * `provides:[{ref:MaterializationProviderRef, impl: deterministicTarget()}]` using the REAL token
 * imported from `@ever-zero/plugin` (exactly as runtime-native imports its token, NOT a cosmetic mirror).
 * It is OPT-IN: the `apply` predicate gates on the `opengap` name-tokens; OFF => zero behavior change.
 *
 * The plugin CONSUMES, never re-implements: `ProjectLayoutRef` (036 layout recognition),
 * `MaterializationProviderRef` (037 generation — code-shaped guests only), `AgentRuntimeRef` (035),
 * the policy gate, the 039 risk-tier engine, and the recognized-location consumers (041 instruction
 * assembly, skills loader, memory store, sub-agent registry, hook/workflow surfaces). It is the FIRST
 * of the OpenGap -> Eve -> Flue integration build order: the seam-discipline patterns it
 * establishes (real-token `provides`, in-plugin convention over a closed core union, honest support
 * record on the existing `ObservabilityPoint`) are reused by the later integration plugins (CON-002).
 *
 * DIVERGENCE FROM THE ILLUSTRATIVE CONTRACT: the contract's `reg.get(ProjectLayoutPoint /
 * GovernanceReaderPoint / MaterializationReaderPoint).add(...)` calls are NOT implemented — those
 * extension points do NOT exist. Instead the plugin exports plain recognizer functions (`isOpenGapRepo`,
 * `readManifest`, `recognize`, `convention`, `bridgeSelection`, `mapComplianceTier`) the host/CLI
 * consumes, and its `register(reg)` adds ONE honest observability sink to the EXISTING
 * `ObservabilityPoint` (no new token/point minted; CON-001). 036's `Convention` union is closed, so
 * the `opengap` convention is an in-plugin shape, never a core `Convention` (see ./contract.ts).
 *
 * HOST/KERNEL BOUNDARY (045 T039; FR-015, Principle 1): the plugin exposes `readManifest` +
 * `bridgeSelection` as PURE recognizer functions; the HOST (apps/cli) — never the kernel and never
 * this plugin's `register`/`provides` — calls them to fold the recognized `agent.yaml` selection
 * fragment into the kernel `DeclarativeSelection`. The kernel never opens `agent.yaml`/`ever.yml`; the
 * plugin never writes an `ever.yml`. The host gates this entirely on the opt-in `extensions:` selection.
 */

import { definePlugin, MaterializationProviderRef, ObservabilityPoint } from "@ever-zero/plugin";
import type { Config, Env, Registrar } from "@ever-zero/plugin";

import { deterministicTarget } from "./materialize-target.js";
import { isOpenGapSelected } from "./select.js";
import { observabilitySink } from "./support.js";
import type { OpenGapPlugin } from "./contract.js";

/** Read the host config's `extensions:` list defensively (Config is an open index-signature record). */
function configExtensions(cfg: Config): readonly string[] | undefined {
  const value = (cfg as Record<string, unknown>).extensions;
  if (Array.isArray(value) && value.every((v) => typeof v === "string")) {
    return value as readonly string[];
  }
  return undefined;
}

/**
 * The opt-in OpenGap compatibility plugin. `apply` is a selection predicate (opt-in only): the plugin
 * activates ONLY when its name-tokens appear in the ever.yml `extensions:` selection. It `provides`
 * the deterministic 037 materialization target against the REAL `MaterializationProviderRef` token,
 * and `register`s ONE honest observability sink on the EXISTING `ObservabilityPoint` so the host can
 * emit the recognition support record (no new token/point minted; CON-001).
 */
export const openGapPlugin: OpenGapPlugin = definePlugin({
  name: "@ever-zero/plugin-opengap",
  apply: (cfg: Config, _env: Env): boolean => isOpenGapSelected(configExtensions(cfg)),
  provides: [
    {
      ref: MaterializationProviderRef,
      impl: deterministicTarget(),
    },
  ],
  register(reg: Registrar): void {
    // The ONLY accumulating contribution: a named, fire-and-forget observability sink on the EXISTING
    // ObservabilityPoint (no new point minted). The host emits `openGapRecognitionEvent()` through it.
    reg.get(ObservabilityPoint).add(observabilitySink());
  },
});
