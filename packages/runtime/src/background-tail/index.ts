/**
 * Background tail — the orchestration that builds the non-home routes after the URL is live (030).
 *
 * Barrel for the background-tail seam + orchestration: the portable `BackgroundBuild` provider
 * (short-work vs durable-job split), the per-route idempotent single-flighted build step, the
 * declared-site-map → traffic-curve signal hand-off, and the build-outcome state for the console.
 * The seam shapes mirror @ever-zero/core's BackgroundBuild (M0); the drivers are plugins. The tail IS
 * the §8.1 prebake/promotion loop — no second build path.
 */

export type {
  BuildKey,
  BuildOutcome,
  BuildStep,
  BackgroundBuildCapabilities,
  BackgroundBuild,
  TrafficRollupRef,
  DeclaredSiteMapRef,
  PrebakeSignal,
  RenderPipeline,
  SingleFlightRegistry,
} from './contracts.js';

export { buildKeyString, BuildSingleFlight } from './idempotency.js';
export { makeBuildStep, buildKeyFor, stepKeyString } from './build-step.js';
export { declaredSiteMapRef, bootstrapSignal, tailRoutes } from './site-map.js';
export { selectPrebakeSignal, isBootstrap, type SignalContext } from './signal.js';
export { warmNavCache, recordFirstRenderTelemetry, navTargets } from './short-work.js';
export {
  isLive,
  didFallBack,
  stateLabel,
  type RouteBuildState,
} from './outcome.js';
export {
  enqueueTail,
  orderTailRoutes,
  type BackgroundTail,
  type TailVersions,
  type RollupResolver,
} from './orchestrator.js';

// --- The REAL RenderPipeline over Runtime.handle (030, FR-009/010): the same-machinery tail bridge ---
export {
  createRuntimePipeline,
  outcomeFromSignals,
  readResponseSignals,
  TAIL_ORIGIN,
  TAIL_USER_AGENT,
  type RuntimePipelineVersions,
  type RuntimePipelineOptions,
  type RenderResponseSignals,
} from './runtime-pipeline.js';

// --- The durable-job DRIVER seam + the default waitUntil/after-style driver (030, FR-005/FR-006) ---
export {
  WaitUntilDriver,
  BackgroundBuildAdapter,
  createDefaultBackgroundBuild,
  immediateAfterResponseHook,
  stepIdempotencyKey,
  DEFAULT_RETRY_POLICY,
  type DurableJobDriver,
  type AfterResponseHook,
  type RetryPolicy,
  type StepObserver,
  type WaitUntilDriverDeps,
  type BackgroundBuildAdapterDeps,
} from './durable-job.js';

// --- The creds-free LOCAL durable driver: real resume() for long-lived hosts (030, FR-005/FR-006/D3) ---
export {
  LocalDurableDriver,
  InMemoryStepStore,
  createLocalDurableBackgroundBuild,
  persistedStepId,
  makeStepRehydrator,
  type StepStore,
  type PersistedStep,
  type PersistedStepStatus,
  type StepRehydrator,
  type LocalDurableDriverDeps,
} from './local-durable-driver.js';
