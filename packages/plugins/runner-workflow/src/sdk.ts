/**
 * Server-only Workflow SDK adapter. Use the host's configured world for every operation.
 * §69, 055 FR-003/004/007. No SDK types leak through the kernel token.
 */
import type { DurableJobHandle, DurableJobSpec, DurableMessage } from "@ever-zero/core";
import { DurableNotProvisionedError } from "@ever-zero/core";

export const WORKFLOW_RUNNER = "workflow" as const;
export const WORKFLOW_INPUT = "ever-zero.input.v1";
export const WORKFLOW_OUTPUT = "ever-zero.output.v1";

export type WorkflowEntry = ((job: DurableJobSpec) => Promise<unknown>) | { readonly workflowId: string };
export interface WorkflowJobRun {
  readonly runId: string;
  readonly status: Promise<string>;
  cancel(): Promise<void>;
  getReadable(options: { namespace: string; startIndex: number }):
    ReadableStream<unknown> & { getTailIndex(): Promise<number> };
  getWritable(options: { namespace: string }): WritableStream<DurableMessage>;
}
export interface WorkflowApi {
  start(entry: WorkflowEntry, args: [DurableJobSpec]): Promise<WorkflowJobRun>;
  getRun(id: string): WorkflowJobRun;
}

/** Never resolve a module name from project data, or default to a cloud deployment. */
export async function loadWorkflowApi(): Promise<WorkflowApi> {
  const target = process.env.WORKFLOW_TARGET_WORLD;
  if (!target || !["local", "@workflow/world-postgres", "vercel"].includes(target)) {
    throw new DurableNotProvisionedError(WORKFLOW_RUNNER, "configure WORKFLOW_TARGET_WORLD in the host");
  }
  if (target === "@workflow/world-postgres" && !process.env.WORKFLOW_POSTGRES_URL?.trim()) {
    throw new DurableNotProvisionedError(WORKFLOW_RUNNER, "missing WORKFLOW_POSTGRES_URL");
  }
  if (target === "vercel" && !process.env.VERCEL_DEPLOYMENT_ID?.trim()) {
    throw new DurableNotProvisionedError(WORKFLOW_RUNNER, "missing VERCEL_DEPLOYMENT_ID");
  }
  const { start, getRun } = await import("workflow/api");
  return { start: (entry, args) => start(entry, args), getRun };
}

/** Unknown or pending states cannot admit an attachment or invent a terminal result. */
export function workflowHandle(id: string, status: string): DurableJobHandle {
  const handle = { id, runner: WORKFLOW_RUNNER };
  switch (status) {
    case "running": return { ...handle, state: "running", ready: true };
    case "completed": return { ...handle, state: "ended", ready: false, endedReason: "completed" };
    case "failed": return { ...handle, state: "ended", ready: false, endedReason: "crashed" };
    case "cancelled": return { ...handle, state: "ended", ready: false, endedReason: "closed" };
    default: return { ...handle, state: "starting", ready: false };
  }
}
