/**
 * @ever-zero/provider-ai-sdk · validate.ts — the validate-or-repair boundary (FR-005, NFR-001, §3).
 *
 * Probabilistic PLANNING is allowed; probabilistic final OUTPUT is not (Constitution Principle 3).
 * The produced object is validated against the kit's Standard Schema (`req.outputSchema`, Zod).
 * On failure a BOUNDED repair loop runs (`RepairPolicy.maxAttempts`); on exhaustion the request is
 * REJECTED with a fatal `validation-exhausted` error — a structurally invalid object NEVER passes
 * through to the client (FR-005, edge case, quickstart §6).
 *
 * TODO(C2 — spec Clarification 2): `maxAttempts` is provisional (research.md C2, config.ts
 *   DEFAULT_REPAIR_POLICY). The doc says "validate / repair" with no limit; routed to Governance.
 */

import { validate as runStandardValidate } from "@ever-zero/core";
import type { StandardSchemaV1 } from "./tokens.js";
import type { RepairPolicy } from "./config.js";
import { AgentError } from "./gateway.js";

/** One validation failure (mirrors the Standard-Schema issue shape). */
export interface ValidationIssue {
  message: string;
  path?: ReadonlyArray<PropertyKey | { key: PropertyKey }>;
}

/** Outcome of one validate pass. */
export type ValidateOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; issues: ReadonlyArray<ValidationIssue> };

/** Run the kit schema's own validator once (no repair). Async-normalized. */
export async function validateOnce<T>(
  schema: StandardSchemaV1<unknown, T>,
  candidate: unknown,
): Promise<ValidateOutcome<T>> {
  const result = await runStandardValidate(schema, candidate);
  if (result.issues === undefined) {
    return { ok: true, value: result.value };
  }
  return { ok: false, issues: result.issues };
}

/** Reported to the trace/agent on each repair attempt (data-model §6 events). */
export interface ValidateEvents {
  onValidate?(ok: boolean): void;
  onRepair?(attempt: number, ok: boolean): void;
}

/**
 * Validate `initial`; if invalid, ask `repair(issues, attempt)` for a corrected candidate, up to
 * `policy.maxAttempts` times. The first valid candidate is returned. On exhaustion, REJECT with a
 * fatal `validation-exhausted` error — never return an invalid object (FR-005, NFR-001).
 *
 * `repair` is injected by the Agent: it re-prompts the model with the validation issues. Returning
 * `undefined` (the model gave up / no repair channel) short-circuits to rejection.
 */
/** How many issue messages to surface in the rejection summary (the rest are summarized as a count). */
export const ISSUE_SUMMARY_LIMIT = 3;

export async function validateOrRepair<T>(args: {
  schema: StandardSchemaV1<unknown, T>;
  initial: unknown;
  policy: RepairPolicy;
  repair: (issues: ReadonlyArray<ValidationIssue>, attempt: number) => Promise<unknown | undefined>;
  events?: ValidateEvents;
}): Promise<T> {
  const { schema, initial, policy, repair, events } = args;

  // A non-finite / negative bound is a config error; clamp to a sane floor so the loop is finite
  // and at least validates the original once (never an infinite or skipped loop). Defaults preserve
  // current behavior for the documented `maxAttempts >= 1` configs.
  const maxAttempts = Number.isFinite(policy.maxAttempts) ? Math.max(0, Math.trunc(policy.maxAttempts)) : 0;

  let candidate: unknown = initial;
  let lastIssues: ReadonlyArray<ValidationIssue> = [];

  // attempt 0 is the original; attempts 1..maxAttempts are repairs.
  for (let attempt = 0; attempt <= maxAttempts; attempt++) {
    const outcome = await validateOnce(schema, candidate);
    const ok = outcome.ok;
    if (attempt === 0) events?.onValidate?.(ok);
    else events?.onRepair?.(attempt, ok);

    if (outcome.ok) return outcome.value;
    lastIssues = outcome.issues;

    if (attempt === maxAttempts) break; // bound reached → reject below
    const next = await repair(outcome.issues, attempt + 1);
    if (next === undefined) break; // no repair produced → reject
    candidate = next;
  }

  // onExhaustion is "reject" by contract; invalid output is never passed through (FR-005).
  throw new AgentError(
    "validation-exhausted",
    `output failed kit-schema validation after ${maxAttempts} repair attempt(s): ${summarizeIssues(lastIssues)}`,
    true,
  );
}

/**
 * Summarize validation issues for the rejection message: the first {@link ISSUE_SUMMARY_LIMIT}
 * messages joined, plus a `(+N more)` tail when there are more. Each message is annotated with its
 * dotted path when present so the failure is actionable (e.g. `title: Required`).
 */
function summarizeIssues(issues: ReadonlyArray<ValidationIssue>): string {
  if (issues.length === 0) return "(no issue detail reported)";
  const head = issues.slice(0, ISSUE_SUMMARY_LIMIT).map(formatIssue).join("; ");
  const extra = issues.length - ISSUE_SUMMARY_LIMIT;
  return extra > 0 ? `${head} (+${extra} more)` : head;
}

/** Format one issue as `path: message` (or just `message` when it has no path). */
function formatIssue(issue: ValidationIssue): string {
  const path = (issue.path ?? [])
    .map((seg) => (typeof seg === "object" && seg !== null ? String(seg.key) : String(seg)))
    .join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}
