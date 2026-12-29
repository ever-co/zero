/**
 * Optional Workflow SDK runner for reviewed durable tasks (§69, 055 FR-001–007).
 * Only the trusted host binds code. Job references and payloads remain data.
 */
import {
  assertSupportedDurableKind, DurableNotProvisionedError,
  type DurableExecutionProvider, type DurableJobSpec,
} from "@ever-zero/core";
import { definePlugin, DurableExecutionProviderRef } from "@ever-zero/plugin";
import { workflowChannel, type WorkflowChannel, type WorkflowChannelOptions } from "./channel.js";
import {
  WORKFLOW_RUNNER, loadWorkflowApi, workflowHandle,
  type WorkflowApi, type WorkflowEntry, type WorkflowJobRun,
} from "./sdk.js";

export { WORKFLOW_INPUT, WORKFLOW_OUTPUT, WORKFLOW_RUNNER, workflowHandle } from "./sdk.js";
export type { WorkflowApi, WorkflowEntry, WorkflowJobRun } from "./sdk.js";
export type { WorkflowChannel, WorkflowChannelOptions } from "./channel.js";

export const WORKFLOW_RUNNER_PLUGIN_NAME = "@ever-zero/plugin-runner-workflow";
export const WORKFLOW_JOB_KINDS = ["task", "rebake"] as const;
type Operation = "status" | "attach" | "end";

export interface WorkflowRunnerOptions {
  /** A host-owned, compiled workflow entry. Never read a module or source from a job. */
  readonly entry?: WorkflowEntry;
  /** An authoritative tenant-scoped grant check, including runs from other processes. */
  readonly canAccess?: (id: string, operation: Operation) => boolean | Promise<boolean>;
  readonly channel?: Omit<WorkflowChannelOptions, "startIndex">;
  /** An embedding may bind a preconfigured world instead of using the host environment. */
  readonly api?: WorkflowApi;
}

export interface WorkflowProvider extends DurableExecutionProvider {
  attach(id: string, startIndex?: number): Promise<WorkflowChannel>;
}

export function createWorkflowDurableProvider(options: WorkflowRunnerOptions = {}): WorkflowProvider {
  // Without a host grant store only runs started in this instance are addressable.
  const local = new Set<string>();
  const ending = new Map<string, Promise<void>>();
  let loading: Promise<WorkflowApi> | undefined;
  function sdk(): Promise<WorkflowApi> {
    if (options.api) return Promise.resolve(options.api);
    loading ??= loadWorkflowApi().catch((error) => {
      loading = undefined;
      throw error;
    });
    return loading;
  }
  async function get(id: string, operation: Operation): Promise<WorkflowJobRun> {
    if (!id.trim() || !(options.canAccess ? await options.canAccess(id, operation) : local.has(id))) {
      throw new Error("No grant for this workflow run.");
    }
    const run = (await sdk()).getRun(id);
    if (run.runId !== id) throw new Error("Workflow run identity mismatch.");
    return run;
  }

  return {
    runner: WORKFLOW_RUNNER,
    kinds: WORKFLOW_JOB_KINDS,
    async start(spec: DurableJobSpec) {
      assertSupportedDurableKind({ runner: WORKFLOW_RUNNER, kinds: WORKFLOW_JOB_KINDS }, spec.kind);
      const { entry } = options;
      if (typeof entry !== "function" &&
        (typeof entry !== "object" || !entry || typeof entry.workflowId !== "string" || !entry.workflowId.trim())) {
        throw new DurableNotProvisionedError(WORKFLOW_RUNNER, "bind a reviewed workflow entry in the host");
      }
      const run = await (await sdk()).start(entry, [spec]);
      if (!options.canAccess) local.add(run.runId);
      // A receipt proves acceptance only. A second lookup can fail after acceptance,
      // so never risk a duplicate submission by making start depend on status.
      return workflowHandle(run.runId, "pending");
    },
    async status(id) {
      return workflowHandle(id, await (await get(id, "status")).status);
    },
    async attach(id, startIndex = 0) {
      const run = await get(id, "attach");
      if (!workflowHandle(id, await run.status).ready) throw new Error("Workflow run is not ready.");
      return workflowChannel(run, { ...options.channel, startIndex });
    },
    async end(id, _reason) {
      const run = await get(id, "end");
      const pending = ending.get(id);
      if (pending) return pending;
      const cancellation = (async () => {
        if (workflowHandle(id, await run.status).state === "ended") return;
        try {
          await run.cancel();
        } catch (error) {
          // A concurrent natural finish is already an idempotent end.
          if (workflowHandle(id, await run.status).state !== "ended") throw error;
        }
      })();
      ending.set(id, cancellation);
      try {
        await cancellation;
      } finally {
        ending.delete(id);
      }
    },
  };
}

export function createWorkflowRunnerPlugin(options: WorkflowRunnerOptions = {}) {
  return definePlugin({
    name: WORKFLOW_RUNNER_PLUGIN_NAME,
    provides: [{ ref: DurableExecutionProviderRef, impl: () => createWorkflowDurableProvider(options) }],
  });
}

export const workflowRunnerPlugin = createWorkflowRunnerPlugin();
export default workflowRunnerPlugin;
