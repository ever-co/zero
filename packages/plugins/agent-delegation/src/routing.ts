/** 060 FR-011–012. Choose from a host-approved roster and follow the original reservation on replay. */
import { DelegationError, type BackgroundChild, type ChildRequest, type SharedDelegation } from "./types.js";
import type { TaskSummary } from "./board.js";

export interface AssignmentTarget {
  readonly agent: string;
  readonly description: string;
}

export type AssignmentSelector = (
  candidates: readonly AssignmentTarget[], prompt: string, signal?: AbortSignal,
) => string | Promise<string>;

export type AssignmentRoute =
  | { kind: "existing"; task: TaskSummary }
  | { kind: "started"; child: BackgroundChild & { readonly id: string } };

function text(value: string, limit: number): boolean {
  return typeof value === "string" && value.trim() !== "" && value.length <= limit &&
    !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(value) && new TextEncoder().encode(value).length <= limit;
}

/** The host binds the key to one immutable work item and authorizes the menu before every call. */
export async function routeAssignment(
  board: SharedDelegation,
  key: string,
  targets: readonly AssignmentTarget[],
  request: Omit<ChildRequest, "agent">,
  select?: AssignmentSelector,
  signal?: AbortSignal,
): Promise<AssignmentRoute> {
  const { prompt, steps } = request;
  if (!text(key, 512) || typeof prompt !== "string" || !prompt.trim() || prompt.length > 8192 ||
      /[\ud800-\udfff]/u.test(prompt) || new TextEncoder().encode(prompt).length > 8192 ||
      !targets.length || targets.length > 64) throw new DelegationError("grant");
  const tools = request.tools && [...request.tools];
  const roster = Object.freeze(targets.map(({ agent, description }) => {
    if (!text(agent, 512) || agent.trim() !== agent || !text(description, 1024)) throw new DelegationError("grant");
    return Object.freeze({ agent, description });
  }));
  const names = new Set(roster.map(row => row.agent));
  if (names.size !== roster.length) throw new DelegationError("grant");
  function inspect(): AssignmentRoute | undefined {
    if (signal?.aborted) throw new DelegationError("cancelled");
    const task = board.tasks.assignment(key);
    if (!task) return;
    if (!names.has(task.agent)) throw new DelegationError("grant");
    return { kind: "existing", task };
  }
  const existing = inspect();
  if (existing) return existing;
  let agent: string | undefined;
  try {
    agent = roster.length === 1 ? roster[0]!.agent : await select?.(roster, prompt, signal);
  } catch {
    throw new DelegationError(signal?.aborted ? "cancelled" : "execution");
  }
  if (!agent || !names.has(agent)) throw new DelegationError("grant");
  if (signal?.aborted) throw new DelegationError("cancelled");
  try {
    const child = board.assign(key, { agent, prompt, tools, steps }, signal);
    return { kind: "started", child };
  } catch (error) {
    if (error instanceof DelegationError && error.code === "duplicate") {
      const winner = inspect();
      if (winner) return winner;
    }
    throw error;
  }
}
