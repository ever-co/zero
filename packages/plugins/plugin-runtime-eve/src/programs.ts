/** 063 FR-026–028. Project build settings only. No engine on the application host. */
import type { WorkflowToolOptions } from "eve/tools/workflow";

export interface ChildProgram {
  readonly mode: "foreground" | "background";
  readonly childLimit: number;
}

export interface CatalogProgram {
  readonly mode: "catalog";
  readonly childLimit: number;
  readonly program: readonly string[];
  readonly directOnly: readonly string[];
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new TypeError("Invalid program review");
}

function names(values: readonly string[] | undefined) {
  check(Array.isArray(values) && values.length <= 512);
  const seen = new Set<string>();
  for (const name of values) {
    check(typeof name === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(name) &&
      !Object.hasOwn(Object.prototype, name) && !seen.has(name));
    seen.add(name);
  }
  return seen;
}

/** Pass the result to workflow() in an authored service tool module.
 * Catalog mode requires an independently supplied, complete and fixed inventory.
 * Exclusions constrain the program only. Each tool must still authorize each call.
 */
export function serviceProgramOptions(review: ChildProgram): WorkflowToolOptions;
export function serviceProgramOptions(review: CatalogProgram, inventory: readonly string[]): WorkflowToolOptions;
export function serviceProgramOptions(
  review: ChildProgram | CatalogProgram, inventory?: readonly string[],
): WorkflowToolOptions {
  check(review && typeof review === "object" && !Array.isArray(review));
  const { mode, childLimit: maxSubagents } = review;
  check(Number.isInteger(maxSubagents) && maxSubagents >= 1 && maxSubagents <= 128);
  const fields = mode === "catalog" ? ["mode", "childLimit", "program", "directOnly"] : ["mode", "childLimit"];
  check(Object.keys(review).length === fields.length && fields.every(key => Object.hasOwn(review, key)));

  if (mode !== "catalog") {
    check((mode === "foreground" || mode === "background") && inventory === undefined);
    return Object.freeze({ mode: mode === "foreground" ? "execute" : "task", tools: false, maxSubagents });
  }

  const remaining = names(inventory);
  const approved = names(review.program);
  const direct = names(review.directOnly);
  check(approved.size > 0);
  for (const name of approved) check(remaining.delete(name));
  for (const name of direct) check(remaining.delete(name));
  check(remaining.size === 0);
  return Object.freeze({
    mode: "execute", tools: true, maxSubagents, exclude: Object.freeze([...direct].sort()),
  });
}

function requireComplete(ok: unknown): asserts ok {
  if (!ok) throw new TypeError("Incomplete program result");
}

function record(input: unknown): Record<string, unknown> {
  requireComplete(input !== null && typeof input === "object" && !Array.isArray(input));
  return input as Record<string, unknown>;
}

/** 063 FR-029. For an already correlated catalog call. The payload still needs a domain schema. */
export function completedProgramValue(output: unknown, expectedCalls: number): unknown {
  requireComplete(Number.isInteger(expectedCalls) && expectedCalls >= 0 && expectedCalls <= 1024);
  const envelope = record(output);
  requireComplete(envelope.type === "json" && Object.hasOwn(envelope, "value"));
  const body = record(envelope.value);
  requireComplete(Object.hasOwn(body, "result") && body.result !== undefined &&
    Object.hasOwn(body, "calls") && !Object.hasOwn(body, "error"));
  if (Object.hasOwn(body, "notCompleted")) {
    requireComplete(Array.isArray(body.notCompleted) && body.notCompleted.length === 0);
  }
  const calls = record(body.calls);
  requireComplete(Object.hasOwn(calls, "completed") && calls.completed === expectedCalls);
  for (const [outcome, count] of Object.entries(calls)) {
    if (outcome !== "completed") {
      requireComplete(["failed", "rejected", "interrupted", "abandoned"].includes(outcome) && count === 0);
    }
  }
  return body.result;
}
