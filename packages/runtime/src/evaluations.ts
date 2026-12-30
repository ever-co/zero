/** §23, spec 059 FR-006. Portable checks for isolated conversation sessions. */
import type { ConversationControls, RuntimeHandle, SessionFacet } from "@ever-zero/core";
import { z } from "zod";

const encoder = new TextEncoder();
const bounded = (limit: number) => z.string().max(limit).refine(s =>
  /[^ \t\r\n\v\f]/.test(s) && !/[\ud800-\udfff]/u.test(s) && encoder.encode(s).length <= limit);
const fragment = bounded(1_024);
const list = z.array(fragment).min(1).max(16).refine(xs => new Set(xs).size === xs.length);
const amount = z.int().nonnegative();
const limits = z.strictObject({
  inputTokens: amount.optional(), outputTokens: amount.optional(), costMicros: amount.optional(),
}).refine(value => Object.values(value).some(n => n !== undefined));
const turn = z.strictObject({
  message: bounded(8_192), equals: fragment.optional(), includes: list.optional(),
  excludes: list.optional(), signals: list.optional(), recover: z.boolean().optional(),
}).refine(value => value.equals !== undefined || value.includes !== undefined);
const suite = z.array(z.strictObject({
  turns: z.array(turn).min(1).max(16), limits: limits.optional(),
})).min(1).max(64);

export type ConversationCase = z.infer<typeof suite>[number];
export type EvaluationUsage = z.infer<typeof limits>;
export type EvaluationFailure = "open" | "send" | "reply" | "content" | "recovery" |
  "usage" | "budget" | "cancelled" | "close";

export interface ConversationResult {
  readonly turns: number;
  readonly matched: number;
  readonly signals: number;
  readonly failure: EvaluationFailure | null;
  readonly cleanupFailed: boolean;
  readonly usage: EvaluationUsage | null;
}
export interface ConversationReport {
  readonly version: 1;
  readonly passed: number;
  readonly failed: number;
  readonly cases: readonly ConversationResult[];
}

export interface EvaluationSession {
  readonly controls: Pick<ConversationControls, "send" | "recover" | "inspect"> | undefined;
  close(): Promise<void>;
}
export type EvaluationTarget = (signal?: AbortSignal) => Promise<EvaluationSession>;

export function sessionEvaluationTarget(sessions: SessionFacet, handle: RuntimeHandle): EvaluationTarget {
  return async () => {
    const session = await sessions.openSession(handle);
    return { controls: session.conversation, close: () => sessions.closeSession(session) };
  };
}

export function parseConversationCases(input: unknown): ConversationCase[] {
  const parsed = suite.safeParse(input);
  if (!parsed.success) throw new TypeError("Invalid conversation cases");
  return parsed.data;
}

export function gradeConversationTurn(rule: ConversationCase["turns"][number], reply: string) {
  return {
    passed: (rule.equals === undefined || reply === rule.equals) &&
      (rule.includes ?? []).every(term => reply.includes(term)) &&
      !(rule.excludes ?? []).some(term => reply.includes(term)),
    signals: rule.signals?.length ?? 0,
    matched: rule.signals?.filter(term => reply.includes(term)).length ?? 0,
  };
}

// Shift the canonical decimal before rounding. Multiplying 0.000123 by 1e6 in binary
// would charge 124 microdollars for a published price of exactly 123.
function micros(price: number): number {
  const [digits, power] = price.toString().split("e");
  return Math.ceil(Number(digits + "e" + (Number(power ?? 0) + 6)));
}

async function observe(controls: NonNullable<EvaluationSession["controls"]>, signal?: AbortSignal) {
  const snapshot = await controls.inspect?.(signal);
  const usage = snapshot?.usage;
  if (!usage) return null;
  const price = usage.costUsd;
  if (price !== undefined && (typeof price !== "number" || !Number.isFinite(price) || price < 0)) return null;
  const result = limits.safeParse({
    inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
    ...(price === undefined ? {} : { costMicros: micros(price) }),
  });
  return result.success ? result.data : null;
}

async function evaluateOne(test: ConversationCase, open: EvaluationTarget, signal?: AbortSignal): Promise<ConversationResult> {
  let phase: EvaluationFailure = "open";
  let failure: EvaluationFailure | null = null;
  let turns = 0, matched = 0, signals = 0;
  let cleanupFailed = false;
  let usage: EvaluationUsage | null = null;
  let session: EvaluationSession | undefined;
  try {
    signal?.throwIfAborted();
    session = await open(signal);
    const controls = session.controls;
    if (!controls) throw new Error();
    for (const rule of test.turns) {
      signal?.throwIfAborted();
      phase = "send";
      turns++;
      const reply = await controls.send(rule.message, {
        idempotencyKey: crypto.randomUUID(), ...(signal && { signal }),
      });
      signal?.throwIfAborted();
      phase = "reply";
      if (reply.status !== "completed" || typeof reply.text !== "string") {
        failure = "reply";
        break;
      }
      const result = gradeConversationTurn(rule, reply.text);
      signals += result.signals;
      matched += result.matched;
      if (!result.passed) { failure = "content"; break; }
      if (rule.recover) {
        phase = "recovery";
        const { text, receipt } = reply;
        const saved = receipt && await controls.recover?.(receipt, signal);
        if (!saved || saved.receipt !== receipt || saved.status !== "completed" || saved.text !== text) {
          failure = "recovery";
          break;
        }
      }
    }
    signal?.throwIfAborted();
    if (!failure && test.limits) {
      phase = "usage";
      usage = await observe(controls, signal);
      for (const key of ["inputTokens", "outputTokens", "costMicros"] as const) {
        const ceiling = test.limits[key];
        if (ceiling === undefined) continue;
        const actual = usage?.[key];
        if (actual === undefined) { failure = "usage"; break; }
        if (actual > ceiling) failure = "budget";
      }
    }
  } catch {
    failure = signal?.aborted ? "cancelled" : phase;
  } finally {
    if (session) {
      try { await session.close(); }
      catch { cleanupFailed = true; failure ??= "close"; }
    }
  }
  if (signal?.aborted && !failure) failure = "cancelled";
  return { turns, matched, signals, failure, cleanupFailed, usage };
}

export async function evaluateConversations(
  input: unknown, open: EvaluationTarget, signal?: AbortSignal,
): Promise<ConversationReport> {
  const suite = parseConversationCases(input);
  const cases: ConversationResult[] = [];
  for (const test of suite) cases.push(await evaluateOne(test, open, signal));
  const failed = cases.filter(row => row.failure !== null).length;
  return { version: 1, passed: cases.length - failed, failed, cases };
}

const reportSchema = z.strictObject({
  version: z.literal(1), passed: amount, failed: amount,
  cases: z.array(z.strictObject({
    turns: amount.max(16), matched: amount.max(256), signals: amount.max(256),
    failure: z.enum(["open", "send", "reply", "content", "recovery", "usage", "budget", "cancelled", "close"]).nullable(),
    cleanupFailed: z.boolean(), usage: limits.nullable(),
  })).min(1).max(64),
});

/** Serialize only the closed schema. A reporter receives no provider objects or source cases. */
export function conversationArtifacts(report: ConversationReport) {
  const validated = reportSchema.safeParse(report);
  if (!validated.success) throw new TypeError("Invalid conversation report");
  const clean = validated.data;
  if (clean.passed + clean.failed !== clean.cases.length ||
      clean.failed !== clean.cases.filter(row => row.failure).length ||
      clean.cases.some(row => row.matched > row.signals || (!row.failure && (row.cleanupFailed || !row.turns)))) {
    throw new TypeError("Inconsistent conversation report");
  }
  const tests = clean.cases.map((row, i) => {
    const failure = row.failure ? `<failure type="${row.failure}" message="turn ${row.turns}"/>` : "";
    return `<testcase name="case-${i + 1}">${failure}</testcase>`;
  });
  const junit = `<testsuite name="conversations" tests="${tests.length}" failures="${clean.failed}">${tests.join("")}</testsuite>`;
  return Object.freeze({ json: JSON.stringify(clean), junit });
}

/** An exporter failure cannot trigger another turn. Each callback gets only serialized artifacts. */
export async function publishConversationReport(
  report: ConversationReport,
  reporters: readonly ((artifacts: ReturnType<typeof conversationArtifacts>) => void | Promise<void>)[],
): Promise<readonly boolean[]> {
  const artifacts = conversationArtifacts(report);
  return Promise.all(reporters.map(async reporter => {
    try { await reporter(artifacts); return true; } catch { return false; }
  }));
}
