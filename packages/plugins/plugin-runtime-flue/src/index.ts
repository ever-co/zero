/**
 * @ever-zero/plugin-runtime-flue — the OPT-IN Flue runtime integration plugin (044-plugin-runtime-flue).
 *
 * Package role: run a code-free Ever Zero data repo on the external OSS Flue agent-harness
 *   (`withastro/flue`, Apache-2.0, on pi-ai) through Flue's PUBLIC surface only. A Flue agent IS a TS
 *   module, so the integration is data->Flue-code transpile via the 037 generation layer, provided
 *   behind @ever-zero/core's REAL `AgentRuntimeRef` (035) — it mints NO new token. In-process by default
 *   (deploy/sdk opt-in); never a default (the native Ever Zero runtime stays the OSS default); never
 *   vendored/forked (the @ever-zero/deploy-vercel precedent).
 *
 * The default export is the `definePlugin(...)` value the kernel loads (Phase C, T019); during the
 *   Phase-A scaffold it is a placeholder so the package resolves from the repo root and Phase B tests
 *   import-resolve and fail RED. The named exports expose the typed surface (contracts/config/the seam
 *   factories) for hosts + tests.
 *
 * FR/CON: FR-001/FR-003/FR-004/FR-008. Constitution P1/P2/P6/P8/P9/P10/P11. Additive — provides only;
 *   nothing in any @ever-zero/* package is removed/renamed/broken.
 */

// --- Vendored spec contracts (authoritative copy in docs/specs; moves together) ---
export {
  FLUE_TARGET,
  FLUE_TOKENS,
} from "./contracts.js";
export type {
  FlueTarget,
  FlueToken,
  FlueRunMode,
  FlueDeployTarget,
  FlueRuntimeConfig,
  FlueArtifactKind,
  FlueRuntimeContract,
  FlueMaterializationTargetContract,
  FlueProvisioning,
  RuntimeCtx,
  RuntimeHandle,
} from "./contracts.js";

// --- The vendored ever.yml config surface (defaults + guards) ---
export {
  FLUE_RUN_MODES,
  FLUE_SANDBOX_HOSTS,
  FLUE_MCP_BACKENDS,
  FLUE_DEPLOY_TARGETS,
  DEFAULT_FLUE_RUN_MODE,
  DEFAULT_FLUE_SANDBOX,
  DEFAULT_FLUE_MCP,
  DEFAULT_FLUE_COMMIT_GENERATED,
  DEFAULT_FLUE_OUTPUT_DIR,
  FlueConfigError,
  parseFlueConfig,
  flueConfigGuards,
} from "./config.js";
export type { ResolvedFlueConfig, FlueSandboxHost } from "./config.js";

// --- The seam factories (Phase C — implemented) ---
export { makeFlueRuntime } from "./provider.js";
export type { FlueRuntimeContext } from "./provider.js";
export {
  makeFlueMaterializationTarget,
  makeFlueMaterializationProvider,
  FlueMaterializeError,
} from "./materialize.js";
export type {
  FlueMaterializationTarget,
  FlueTargetDeps,
  FlueProviderDeps,
} from "./materialize.js";
// The cold-path transpile facade (delegates to the materialization provider) + its module-set type.
export { transpileFlueModules } from "./transpile.js";
export type { FlueModuleSet } from "./transpile.js";
// The least-privilege manifest facade (delegates to FLUE_NEEDS) + its shape.
export { flueManifest } from "./manifest.js";
export type { FlueManifest } from "./manifest.js";

// --- The deterministic generators / verbatim copy / AI codegen (the Flue specifics) ---
export { renderFlueAgent } from "./gen/agent-skeleton.js";
export type { FlueAgentFacts } from "./gen/agent-skeleton.js";
export { toPiAiModelString, renderSandboxField, renderMcpField } from "./gen/field-maps.js";
export { copyVerbatim, copyUserToolGuarded } from "./gen/copy.js";
export type { CopyUnit, GuardedCopyOptions } from "./gen/copy.js";
export { generateFlueTool } from "./gen/codegen-tool.js";
// The canonical typed-Flue-tool-module schema the AI tool-codegen path constrains to (FR-008).
export { FLUE_TS_MODULE_SCHEMA } from "./gen/tool-schema.js";
export type { FlueToolModule } from "./gen/tool-schema.js";

// --- The layered eval-gate (L1 typecheck → L2 `flue build` → L3 golden) ---
export { runFlueBuildGate, evalFlueGate, spawnFlueBuildRunner } from "./eval-gate-flue.js";
export type { FlueBuildRunner, FlueEvalOpts, SpawnFlueBuildOptions } from "./eval-gate-flue.js";

// --- The request-path facet + the pi-ai turn ↔ Output/Delta maps ---
export {
  makeInProcessFacet,
  makeLazyInProcessFacet,
  makeAsyncLazyInProcessFacet,
  adaptFlueAgent,
  loadRealFlueEngine,
} from "./run/in-process.js";
export type { FlueInProcessEngine } from "./run/in-process.js";
export { toPiInput, toOutputPayload, toDelta } from "./map.js";

// --- The (target,dataVersion,seed,artifactPath) cache key + commit marking ---
export { flueCacheKey, flueCacheKeyString, resolveOutDir, markGeneratedArtifact } from "./cache.js";
export type { GeneratedMarker } from "./cache.js";

// --- The opt-in selection: token match, fail-closed select, least-privilege manifest ---
export {
  matchesFlueToken,
  flueSelect,
  FLUE_NEEDS,
  FLUE_REQUIRED_PACKAGES,
  FLUE_NODE_FLOOR,
} from "./hooks/select.js";
export type { FlueSelectContext } from "./hooks/select.js";
export { flueIsSelected } from "./hooks/apply.js";
export { flueRenderSetup, stageAndValidateFlue } from "./hooks/render-setup.js";
export type {
  FlueStageContext,
  FlueStageResult,
  FlueStageOk,
  FlueStageError,
} from "./hooks/render-setup.js";

// --- The sandbox + MCP backend selectors (default Ever Zero; Flue opt-in) ---
export { resolveSandbox } from "./bridge/sandbox.js";
export type { ResolvedSandbox } from "./bridge/sandbox.js";
export { resolveMcp } from "./bridge/mcp.js";
export type { ResolvedMcp, FlueMcpBackend } from "./bridge/mcp.js";

// --- The opt-in deploy escalation (default in-process; honest provisioning, never a fake URL) ---
export { escalateToDeploy, FLUE_DEPLOY_SECRET_BY_TARGET } from "./run/deploy.js";
export type { FlueDeployContext } from "./run/deploy.js";

// --- The reachable-when-enabled channels bridge (no active channel until the seam lands; CL-5) ---
export { reachableFlueChannels, FLUE_CHANNEL_NAMES } from "./bridge/channels.js";
export type { FlueChannelsContext } from "./bridge/channels.js";

/** This package's name (the canonical `@ever-zero/plugin-runtime-flue` token). */
export const PLUGIN_NAME = "@ever-zero/plugin-runtime-flue";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* plugins. */
export const VERSION = "0.0.0";

import { definePlugin, MaterializationProviderRef } from "@ever-zero/plugin";
import type { Config, Env, Registrar } from "@ever-zero/plugin";
// The tokens the plugin PROVIDES/the kernel RESOLVES are the REAL `AgentRuntimeRef` (035, @ever-zero/core)
// and `MaterializationProviderRef` (037, minted in @ever-zero/plugin — where every ref is minted); the
// plugin mints NO new token.
import { AgentRuntimeRef } from "@ever-zero/core";
import type { AgentProvider } from "@ever-zero/core";
import { makeFlueRuntime, type FlueRuntimeContext } from "./provider.js";
import { makeFlueMaterializationProvider, type FlueProviderDeps } from "./materialize.js";
import { flueIsSelected } from "./hooks/apply.js";
import { flueRenderSetup } from "./hooks/render-setup.js";

/**
 * The plugin value the kernel loads. OPT-IN (`apply` is true ONLY when the Flue runtime is selected;
 * the native runtime is the OSS default). It PROVIDES two REAL @ever-zero/core tokens (mints neither):
 *   - `AgentRuntimeRef` (035) — the Flue runtime (request path = `requestFacet()`); and
 *   - `MaterializationProviderRef` (037) — the SELF-CONTAINED Flue materialization provider, so a
 *     `runtime: flue` boot binds it as the one winner (`booted.materialize`) and the data→Flue-code
 *     transpile reaches the engine (the self-contained deterministic-provider precedent).
 * Both are singletons resolved once at boot (§32/§75.3). It taps `render:setup` to stage + validate the
 * transpiled tree before serve, and attaches WITHOUT editing any @ever-zero/* file — the @ever-zero/runtime-native
 * + @ever-zero/deploy-vercel precedent (additive; FR-003/FR-004/P8).
 *
 * Materialization wiring (CL-1, RESOLVED): `resolveMaterialize` binds a plugin's
 * `MaterializationProviderRef` by scanning `provides[]`, and the kernel threads the resolved default
 * `AgentProvider` onto the provider factory ctx (the 037 AI path is that same `generate`). So the Flue
 * provider is contributed via `provides` (below); `register` remains a well-defined no-op reserved for
 * future accumulating contributions (no new token/point; no @ever-zero/* edit).
 */
export default definePlugin({
  name: PLUGIN_NAME,
  // Opt-in: the plugin contributes nothing unless ever.yml selects the Flue runtime (FR-019).
  apply: (cfg: Config, _env: Env): boolean => flueIsSelected(cfg),
  provides: [
    {
      ref: AgentRuntimeRef,
      impl: (ctx: unknown) => makeFlueRuntime(ctx as FlueRuntimeContext),
      lifetime: "singleton",
    },
    {
      // The Flue materialization provider (037). The kernel injects the resolved default AgentProvider
      // as `ctx.agent` (resolve-materialize) — read here for the constrained AI tool-codegen path.
      ref: MaterializationProviderRef,
      impl: (ctx: unknown) => makeFlueMaterializationProvider(flueMaterializeDepsFromCtx(ctx)),
      lifetime: "singleton",
    },
  ],
  register(_reg: Registrar): void {
    // Well-defined no-op (parity with @ever-zero/plugin-runtime-eve): materialization is contributed via
    // `provides[MaterializationProviderRef]` above; `register` is reserved for future accumulating
    // contributions (no new token/point minted; additive; no @ever-zero/* edit).
  },
  hooks: {
    "render:setup": (ctx: unknown): void => {
      flueRenderSetup(ctx);
    },
  },
});

/**
 * Build the Flue materialization provider deps from the kernel-injected factory context: the resolved
 * default `AgentProvider` (`ctx.agent` / `ctx.boot.agent`, or a host-injected `ctx.options.agent`) for
 * the AI tool-codegen path, plus an optional reproducibility `seed`. A deterministic/copy-only repo
 * needs no agent; a YAML/learned tool with none makes `materialize` fail loud (never fabricate).
 */
function flueMaterializeDepsFromCtx(ctx: unknown): FlueProviderDeps {
  const c = (ctx ?? {}) as {
    agent?: unknown;
    boot?: { agent?: unknown };
    options?: Record<string, unknown>;
  };
  const candidate = c.agent ?? c.boot?.agent ?? c.options?.["agent"];
  const seedRaw = c.options?.["seed"];
  return {
    ...(isAgentProvider(candidate) ? { agent: candidate } : {}),
    ...(typeof seedRaw === "number" ? { seed: seedRaw } : {}),
  };
}

/** Structural guard for an injected `AgentProvider` (exposes `generate`); no vendor type leaks. */
function isAgentProvider(value: unknown): value is AgentProvider {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as AgentProvider).generate === "function"
  );
}
