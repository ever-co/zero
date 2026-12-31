/** 063 FR-030. Validate an execution policy without importing a program engine. */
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

export interface ProgramPolicy {
  readonly mode: ChildProgram["mode"] | CatalogProgram["mode"];
  readonly childLimit: number;
  readonly directOnly: readonly string[];
  /** Static filter only. The tool still needs a live grant. */
  allows(name: string): boolean;
  /** Create once per run and keep across all local steps. */
  start(): { takeChild(): boolean };
}

export function compileProgram(
  review: ChildProgram | CatalogProgram, inventory?: readonly string[],
): ProgramPolicy {
  check(review && typeof review === "object" && !Array.isArray(review));
  const { mode, childLimit } = review;
  check(Number.isInteger(childLimit) && childLimit >= 1 && childLimit <= 128);
  const fields = mode === "catalog" ? ["mode", "childLimit", "program", "directOnly"] : ["mode", "childLimit"];
  check(Object.keys(review).length === fields.length && fields.every(key => Object.hasOwn(review, key)));

  let approved: Set<string>;
  let direct: Set<string>;
  if (mode === "catalog") {
    const remaining = names(inventory);
    approved = names(review.program);
    direct = names(review.directOnly);
    check(approved.size > 0);
    for (const name of approved) check(remaining.delete(name));
    for (const name of direct) check(remaining.delete(name));
    check(remaining.size === 0);
  } else {
    check((mode === "foreground" || mode === "background") && inventory === undefined);
    approved = new Set();
    direct = new Set();
  }
  return Object.freeze({
    mode, childLimit, directOnly: Object.freeze([...direct].sort()),
    allows: (name: string) => approved.has(name),
    start() {
      let remaining = childLimit;
      return Object.freeze({
        takeChild() {
          if (!remaining) return false;
          remaining -= 1;
          return true;
        },
      });
    },
  });
}

function requireComplete(ok: unknown): asserts ok {
  if (!ok) throw new TypeError("Incomplete program result");
}

function record(input: unknown): Record<string, unknown> {
  requireComplete(input !== null && typeof input === "object" && !Array.isArray(input));
  return input as Record<string, unknown>;
}

/** Accept a correlated receipt and return untrusted data for application-specific validation. */
export function completedValue(receipt: unknown, expectedCalls: number): unknown {
  requireComplete(Number.isInteger(expectedCalls) && expectedCalls >= 0 && expectedCalls <= 1024);
  const body = record(receipt);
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
