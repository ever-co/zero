/**
 * @ever-zero/plugin-runner-temporal — the OSS opt-in Temporal durable-execution provider (055, FR-007a).
 * Binds `DurableExecutionProviderRef` (`'ever.durable-execution'`) to Temporal's workflow model;
 * selected by `runner: temporal` in `ever.yml`; OPT-IN, never default (NFR-005 — the creds-free
 * in-process `process` runner is the zero-config default). The attach channel's BYTE transport
 * binds to the HOST RELAY via the channel's optional `publishUrl` while uplink stdin rides
 * Temporal SIGNALS (the KEY NUANCE). This package is one of the two feature scopes where the
 * Temporal backend is named (FR-008); the core seam stays vendor-neutral.
 */

export {
  createTemporalDurableProvider,
  durableStateOfWorkflowStatus,
  TEMPORAL_API_KEY_NAME,
  TEMPORAL_DURABLE_KINDS,
  TEMPORAL_JOB_WORKFLOW,
  TEMPORAL_RUNNER,
} from "./temporal-provider.js";
export type {
  TemporalDurableExecutionProvider,
  TemporalDurableProviderOptions,
} from "./temporal-provider.js";

export {
  adaptTemporalToChannel,
  endedReasonOfWorkflowStatus,
  TEMPORAL_CONTROL_SIGNAL,
  TEMPORAL_INPUT_SIGNAL,
} from "./temporal-channel.js";
export type {
  AdaptTemporalToChannelOptions,
  TemporalBoundChannel,
} from "./temporal-channel.js";

export { lazyTemporalClientLoader } from "./temporal-surface.js";
export type {
  TemporalClientLoader,
  TemporalClientSurface,
  TemporalWorkflowHandle,
} from "./temporal-surface.js";

export {
  createTemporalRunnerPlugin,
  TEMPORAL_RUNNER_MANIFEST,
  TEMPORAL_RUNNER_PLUGIN_NAME,
  temporalOptionsFromConfig,
  temporalRunnerPlugin,
} from "./plugin.js";
export { default } from "./plugin.js";
