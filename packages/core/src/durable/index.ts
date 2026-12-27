/**
 * @ever-zero/core durable — the 055 durable-execution seam barrel (contracts/durable-execution-seam.ts).
 * The capability TYPE (`DurableExecutionProvider`) lives here; the selection TOKEN
 * (`DurableExecutionProviderRef = defineToken<DurableExecutionProvider>('ever.durable-execution')`)
 * is minted in `@ever-zero/plugin/src/tokens.ts` — @ever-zero/core re-exports the type, never the token
 * (FR-001). NATIVE phrasing only: no product/runner name appears anywhere under src/durable/.
 */

export {
  assertSupportedDurableKind,
  DEFAULT_DURABLE_RUNNER,
  DURABLE_EXECUTION_TOKEN_ID,
  DurableNotProvisionedError,
  isOptInDurableRunner,
  UnsupportedDurableJobKindError,
} from "./durable-execution.js";
export type {
  DurableDataRepoRef,
  DurableEndedReason,
  DurableExecutionProvider,
  DurableJobHandle,
  DurableJobKind,
  DurableJobSpec,
  DurableJobState,
  DurableRunnerSelection,
  DurableRunnerToken,
} from "./durable-execution.js";

export { createInProcessDurablePipe } from "./durable-channel.js";
export type { DurableChannel, DurableMessage, InProcessDurablePipe } from "./durable-channel.js";

export {
  createInProcessDurableProvider,
  IN_PROCESS_DURABLE_KINDS,
} from "./in-process-provider.js";
export type {
  InProcessDurableProvider,
  InProcessDurableProviderOptions,
} from "./in-process-provider.js";

export {
  DURABLE_STATUS_EMPTY_TEXT,
  durableRunnerStatusOf,
  IN_PROCESS_ENDPOINT_LABEL,
} from "./durable-status.js";
export type { DurableRunnerStatus } from "./durable-status.js";
