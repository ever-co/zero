/** 068 FR-009. One approved conversation and one bounded page per read. */
import type { RemoteTask, TaskRef } from "./peer.js";
import { check, identifier, object, text } from "./task-wire.js";

export interface TaskFollowUp {
  readonly task: TaskRef;
  readonly messageId: string;
  readonly text: string;
  readonly returnImmediately?: boolean;
}

export interface TaskList {
  readonly task: TaskRef;
  readonly pageSize?: number;
  readonly status?: RemoteTask["status"];
}

export type TaskContextRequest =
  | (TaskFollowUp & { readonly action: "follow" })
  | (TaskList & { readonly action: "list"; readonly pageSize: number });

export interface TaskPage {
  readonly tasks: readonly Pick<RemoteTask, "ref" | "status">[];
  /** A new authorized request. The remote cursor stays inside this worker. */
  readonly next?: (signal?: AbortSignal) => Promise<TaskPage>;
}

export interface TaskContext {
  follow(input: TaskFollowUp, signal?: AbortSignal): Promise<RemoteTask>;
  list(input: TaskList, signal?: AbortSignal): Promise<TaskPage>;
}

export function reference(task: TaskRef) {
  return Object.freeze({
    id: identifier(task.id), context: identifier(task.context), binding: identifier(task.binding),
  });
}

export function admission(input: { returnImmediately?: boolean }) {
  const value = input.returnImmediately;
  check(value === undefined || typeof value === "boolean");
  return value ? { returnImmediately: true } : {};
}

export function followUp(input: TaskFollowUp): TaskFollowUp & { readonly action: "follow" } {
  return Object.freeze({ action: "follow", task: reference(input.task),
    messageId: identifier(input.messageId), text: text(input.text, 8192), ...admission(input) });
}

export function listing(input: TaskList, statuses: ReadonlyMap<string, RemoteTask["status"]>) {
  const { pageSize = 20, status } = input;
  check(Number.isSafeInteger(pageSize) && pageSize >= 1 && pageSize <= 100);
  const state = Array.from(statuses).find(([, v]) => status === v)?.[0];
  check(status === undefined || state);
  const request = Object.freeze({ action: "list" as const, task: reference(input.task),
    pageSize, ...(status && { status }) });
  return { request, state };
}

export function page(result: Record<string, unknown>, input: TaskList & { pageSize: number },
  previous: ReadonlySet<string>, project: (row: Record<string, unknown>) => RemoteTask) {
  const { tasks, pageSize, totalSize, nextPageToken } = result;
  check(Array.isArray(tasks) && pageSize === input.pageSize && tasks.length <= pageSize);
  check(typeof totalSize === "number" && Number.isSafeInteger(totalSize) && totalSize >= tasks.length);
  const cursor = nextPageToken === "" ? "" : identifier(nextPageToken);
  check(!cursor || !previous.has(cursor));
  const seen = new Set<string>();
  const entries = Object.freeze(tasks.map(raw => {
    const { ref, status } = project(object(raw));
    check(ref.context === input.task.context && !seen.has(ref.id));
    check(!input.status || status === input.status);
    seen.add(ref.id);
    return Object.freeze({ ref, status });
  }));
  return { entries, cursor };
}
