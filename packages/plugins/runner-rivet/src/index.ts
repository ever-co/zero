/**
 * @ever-zero/plugin-runner-rivet — the OSS opt-in Rivet durable-execution provider (055).
 * Binds `DurableExecutionProviderRef` (`'ever.durable-execution'`) to Rivet's actor model; selected
 * by `runner: rivet` in `ever.yml`; OPT-IN, never default (NFR-005 — the creds-free in-process
 * `process` runner is the zero-config default). This package is the ONE feature scope where the
 * Rivet backend is named (FR-008); the core seam stays vendor-neutral.
 */

export {
  createRivetDurableProvider,
  durableStateOfRivetStatus,
  RIVET_DURABLE_KINDS,
  RIVET_RUNNER,
  RIVET_TOKEN_NAME,
} from "./rivet-provider.js";
export type {
  RivetDurableExecutionProvider,
  RivetDurableProviderOptions,
} from "./rivet-provider.js";

export { adaptRivetConnectionToChannel } from "./rivet-channel.js";

export { lazyRivetSurfaceLoader } from "./rivet-surface.js";
export type {
  RivetActorConnection,
  RivetActorHandle,
  RivetActorSurface,
  RivetSurfaceLoader,
} from "./rivet-surface.js";

export {
  createRivetRunnerPlugin,
  RIVET_RUNNER_MANIFEST,
  RIVET_RUNNER_PLUGIN_NAME,
  rivetEndpointFromConfig,
  rivetRunnerPlugin,
} from "./plugin.js";
export { default } from "./plugin.js";
