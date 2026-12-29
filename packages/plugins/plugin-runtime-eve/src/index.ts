/**
 * @ever-zero/plugin-runtime-eve — public barrel (043-plugin-runtime-eve, kind: integration).
 *
 * Role: the OPT-IN RuntimeProvider plugin that PROVIDES the @ever-zero/core `AgentRuntimeRef` seam
 *   (id `@ever-zero/core:agent-runtime`, 035-runtime-provider) by INTEGRATING Eve — Vercel's
 *   Apache-2.0 durable-agent framework — as an Ever Zero runtime through Eve's PUBLIC surface only
 *   (the `eve`/`eve/client` package + the stable `/eve/v1` protocol). Eve is an external OSS
 *   project Ever Zero INTEGRATES; it is NEVER vendored, forked, copied, or imported as an internal.
 *   Opt-in only, never a default (OSS-only-defaults rule) — selected by token in `ever.yml`.
 *
 * NAMING: this is an INTEGRATION spec (043), so naming Eve in THIS package's code/docs is allowed,
 *   framed strictly as integration. Native specs (035–042) stay generic; only this package names Eve.
 *
 * FR/CON: FR-001 (provide the runtime seam), FR-008 (run-modes), FR-014/P6 (output stays Untrusted),
 *   NFR-005 (no Eve type crosses @ever-zero/core), NFR-001/NFR-004 (never a default; zero native cost),
 *   Constitution P8 (a swappable plugin — selecting it touches no core), P9 (secrets by name).
 *
 * THIS UNIT (U1 — setup): the package compiles with typed NotImplemented stubs + the vendored
 *   contract; later units make the seam GREEN. The named exports below are the stable public surface
 *   downstream units (and hosts/tests) import.
 */

import { plugin } from "./plugin.js";
import { AgentRuntimeRef } from "@ever-zero/core";

// The plugin value the kernel discovers + loads (provides the runtime token; FR-001).
export default plugin;

// --- The plugin value + its wiring surface (provides the runtime token) ---
export { plugin, eveRuntimeProvider, PLUGIN_NAME } from "./plugin.js";

// --- The Eve runtime provider (the class) + its factory ---
// NOTE: exported as `EveRuntimeProvider` (value) to avoid clashing with the contract's `EveRuntime`
// TYPE re-exported below; both surfaces are intentional + additive.
export type { EveCaller, EveCallerAuth } from "./service/caller.js";
export { EveRuntimeProvider, createEveRuntime } from "./runtime.js";
export type { EveReloadDirective, WriteArtifact } from "./runtime.js";

// --- Config: parse/validate the `runtime.eve` block (secrets by name; blank ⇒ absent) ---
export {
  parseEveConfig,
  assertNoInlineSecret,
  EveConfigError,
  EveConfigSchema,
  DEFAULT_BASE_URL_SECRET,
} from "./config.js";
export type { EveConfig, EveCodegenConfig, EveScheduleConfig } from "./config.js";

// --- Least-privilege needs (P9; per-mode narrowing) + the by-name secret/host constants ---
export {
  EVE_NEEDS,
  needsFor,
  MODEL_KEY_SECRET,
  ROUTE_AUTH_SECRET,
  CHANNEL_TOKEN_SECRET,
  MODEL_ENDPOINT_HOST,
} from "./needs.js";

// --- Materialization manifest + hand-off (037; declare-only, never generate here) ---
export { EVE_REQUIRED_ARTIFACTS, declareEveManifest, EVE_TARGET_ID } from "./manifest.js";
export { eveArtifactStatus } from "./materialize-handoff.js";
export type { EveHandoffOptions } from "./materialize-handoff.js";

// --- Honest capabilities (per run mode) ---
export { capabilitiesFor } from "./capabilities.js";

// --- The request-path facet: the AgentProvider over eve/client (output born Untrusted) ---
export { createEveRequestFacet } from "./request-facet.js";
export type { GetEveClient } from "./request-facet.js";

// --- Channels / schedules / connections facets ---
export {
  eveChannelDescriptors,
  bridgeEveChannels,
  EVE_CHANNEL_NAMES,
} from "./channels-bridge.js";
export type { ChannelProviderBridge, EveChannelName } from "./channels-bridge.js";
export { eveScheduleDescriptors } from "./schedules.js";
export { eveConnectionDescriptors } from "./connections.js";
export type { EveConnectionDescriptor } from "./connections.js";

// --- Observability (host SpanSink; no secret in a span) ---
export { emitRuntimeSpan, EVE_SPAN_NAMES } from "./trace.js";

// --- The service supervisors (subprocess / attach) + the Eve client type-shadow ---
export { createSupervisedService, DEFAULT_LOCAL_BASE_URL } from "./service/supervise.js";
export type {
  SuperviseOptions,
  SuperviseReadinessOptions,
  InjectedSpawn,
  SpawnedChild,
} from "./service/supervise.js";
export { createAttachedService } from "./service/attach.js";
export type { AttachOptions, AttachReadinessOptions } from "./service/attach.js";
export { waitForHealthy, DEFAULT_MAX_ATTEMPTS, DEFAULT_INTERVAL_MS } from "./service/health.js";
export type { EveReadiness, WaitForHealthyOptions } from "./service/health.js";
export { loadEveClient, EveClientUnavailableError } from "./service/eve-client.js";
export type {
  EveClientApi,
  EveClientOptions,
  EveSession,
  EveEvent,
  EveHealth,
  EveStreamOptions,
} from "./service/eve-client.js";

// --- The typed marker for setup stubs (so callers/tests can narrow the red state) ---
export { NotImplementedError, notImplemented } from "./not-implemented.js";

// --- The vendored spec contract types (the single shared source of types for tests + impl) ---
// The docs/specs copy stays authoritative; this re-export gives tests/hosts ONE contract surface.
export type {
  EveSelectionToken,
  EveRunMode,
  EveSandboxBackend,
  EvePluginConfig,
  EveServiceConfig,
  EveServiceSupervisor,
  EveAgentProvider,
  EveRuntime,
  EveRuntimeHandle,
  EveMaterializationTarget,
  EveBuildOutputShape,
  EveCapabilityManifest,
  EveSelfHostProvisioning,
  AgentRuntime,
  ChannelBinding,
  ScheduleBinding,
  SessionStore,
  CapabilityManifest,
} from "./contract.js";

// --- The token this plugin answers (re-exported for hosts/tests) ---
export { AgentRuntimeRef } from "@ever-zero/core";

/** The id of the runtime token this plugin PROVIDES (the @ever-zero/core seam; exposed for diagnostics). */
export const EVE_RUNTIME: string = AgentRuntimeRef.id;

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.0.0";
