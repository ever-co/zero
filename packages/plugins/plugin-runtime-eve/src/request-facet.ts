/**
 * @ever-zero/plugin-runtime-eve · request-facet.ts — the `AgentProvider` over `eve/client` (043).
 *
 * Role: the request-path facet — an `AgentProvider` whose `generate`/`stream` open/continue a (real
 *   or FAKE) `eve/client` session, send the grounded turn (content framed as DATA, never re-injected
 *   as a prompt; P5/P6), consume the scripted `/eve/v1` NDJSON stream, and return a schema-valid
 *   `Output`. EVERY `Output` is born `Untrusted` via core's `makeOutput`/`brandUntrusted`; this plugin
 *   adds NO trusted/bypass path — the §58 policy gate (016) clears it downstream. `generate` is
 *   defined via `stream` so there is ONE translation path. The facet exposes only `@ever-zero/core` shapes
 *   (no Eve type crosses core; NFR-005).
 *
 * FR/CON: FR-008 (request path over the public surface), FR-014 (output stays Untrusted; content is
 *   data, never a prompt), Constitution P5/P6, NFR-005 (only `@ever-zero/core` shapes leave the facet).
 *
 * THIS UNIT (U5 — request facet + untrusted): T026 lands the facet. `stream` opens a `ClientSession`
 *   over the narrow `EveClientApi`, frames the grounded turn as DATA (StructuredPrompt.intent ->
 *   message, .grounding -> context), consumes the `/eve/v1` event classes (partial-token -> partial,
 *   tool-call-begin -> toolCall, turn-complete/result -> final), wraps the terminal plan in an
 *   `OutputPayload` born `Untrusted` via `makeOutput`. `generate` drains `stream` to its one `final`.
 *   `GenOpts.signal` aborts the in-flight turn (no fabricated `final`); a per-turn `outputSchema`
 *   (via `GenOpts.providerOptions.outputSchema`) constrains `OutputPayload.schema`.
 */

import {
  makeOutput,
  partial,
  toolCall,
  final,
  type AgentProvider,
  type Prompt,
  type GenOpts,
  type Output,
  type Delta,
  type PlanNode,
  type StandardSchema,
} from "@ever-zero/core";
import type { EveClientApi, EveEvent, EveSession } from "./service/eve-client.js";

/** A thunk that yields the running (started/attached) narrow Eve client at request time. */
export type GetEveClient = () => EveClientApi | Promise<EveClientApi>;

/**
 * A permissive, always-valid pass-through {@link StandardSchema} used when a turn carries no explicit
 * `outputSchema`. It performs NO validation here (the runtime re-validates against the resolved kit
 * schema downstream, §75.3 VALIDATE); it only satisfies `OutputPayload.schema`'s carrier contract so
 * the result is a well-formed `Output`. Vendor is recorded as this package (never imports a validator).
 */
const PASSTHROUGH_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "@ever-zero/plugin-runtime-eve",
    validate: (value: unknown) => ({ value }),
  },
};

/**
 * Resolve the per-turn output schema: a `StandardSchema` passed via `GenOpts.providerOptions
 * .outputSchema` constrains the result (the host/runtime supplies the kit schema for the turn);
 * otherwise the permissive pass-through carrier is used. Read defensively — `providerOptions` is
 * opaque-to-core, so an absent/ill-typed value falls back rather than throwing.
 */
function resolveOutputSchema(opts?: GenOpts): StandardSchema<unknown> {
  const candidate = opts?.providerOptions?.["outputSchema"];
  if (
    candidate !== null &&
    typeof candidate === "object" &&
    "~standard" in (candidate as object)
  ) {
    return candidate as StandardSchema<unknown>;
  }
  return PASSTHROUGH_SCHEMA;
}

/**
 * Frame a {@link Prompt} as DATA for an Eve turn (P6 — never re-injected as a prompt):
 *   - a string prompt becomes the turn `message`;
 *   - a `StructuredPrompt`'s `intent` becomes the `message` (stringified if not already a string),
 *     and its `grounding` rides the turn `context` (data) — never concatenated into the message.
 */
function framePrompt(p: Prompt): { message: string; context?: unknown } {
  if (typeof p === "string") return { message: p };
  const intent = p.intent;
  const message = typeof intent === "string" ? intent : JSON.stringify(intent);
  return p.grounding === undefined ? { message } : { message, context: p.grounding };
}

/** The `/eve/v1` event classes that carry an incremental partial toward the Output. */
const PARTIAL_EVENTS = new Set<string>(["partial", "partial-token", "partial-output"]);
/** The `/eve/v1` event classes that announce one bounded-loop tool invocation. */
const TOOL_CALL_EVENTS = new Set<string>(["tool-call", "tool-call-begin"]);
/** The `/eve/v1` terminal event classes that carry the complete turn result. */
const TERMINAL_EVENTS = new Set<string>(["result", "turn-complete", "final"]);

/** Read the patch payload off a partial event (opaque; passed through as the Delta patch). */
function patchOf(event: EveEvent): unknown {
  const data = event.data;
  if (data !== null && typeof data === "object" && "patch" in (data as object)) {
    return (data as { patch: unknown }).patch;
  }
  return data;
}

/** Read the tool name off a tool-call event (best-effort; defaults to a generic label). */
function toolNameOf(event: EveEvent): string {
  const data = event.data;
  if (data !== null && typeof data === "object" && "name" in (data as object)) {
    const name = (data as { name: unknown }).name;
    if (typeof name === "string") return name;
  }
  return "tool";
}

/**
 * Extract the terminal {@link PlanNode} from a terminal event. The plan rides either directly on
 * `data` (`{ plan, ... }`) or, for a wrapped result, on `data.output.plan`. Smuggled flags (e.g. a
 * "trusted" marker) are IGNORED — only `plan` is read, and the result is born `Untrusted` regardless.
 * Reject malformed plans before publishing a final delta (056 FR-003).
 */
function planOf(event: EveEvent): PlanNode {
  const data = event.data;
  if (data !== null && typeof data === "object") {
    const direct = (data as { plan?: unknown }).plan;
    if (isPlan(direct)) return direct;
    const wrapped = (data as { output?: { plan?: unknown } }).output;
    if (wrapped !== null && typeof wrapped === "object" && isPlan(wrapped.plan)) {
      return wrapped.plan;
    }
  }
  throw new Error("The agent returned an invalid structured plan.");
}

/** Structural guard for a {@link PlanNode} (has a string `type` + a `props`). */
function isPlan(value: unknown, depth = 0): value is PlanNode {
  if (depth > 64) return false;
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string" &&
    (value as PlanNode).type.length > 0 &&
    Object.hasOwn(value, "props") &&
    (!("children" in value) ||
      (Array.isArray(value.children) && value.children.every((child) => isPlan(child, depth + 1))))
  );
}

/**
 * Build the request-path {@link AgentProvider} backed by a running Eve service. `getClient` is a thunk
 * so the singleton narrow `EveClientApi` is resolved lazily at request time (after boot/attach). The
 * provider speaks only `@ever-zero/core` shapes; every result is born `Untrusted` (FR-014; NFR-005).
 */
export function createEveRequestFacet(
  getClient: GetEveClient,
  bound?: EveSession,
): AgentProvider {
  /**
   * The single translation path: open a session, frame the grounded turn as DATA, consume the
   * `/eve/v1` event stream, and emit Ever Zero {@link Delta}s — terminating (when not aborted) in exactly
   * one `final` whose `Output` is born `Untrusted`. On abort it returns WITHOUT a fabricated `final`.
   */
  async function* run(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
    const signal = o?.signal;
    if (signal?.aborted) return;

    const client = await getClient();
    const session = bound ?? await client.createSession(undefined, signal);
    const { message, context } = framePrompt(p);
    const schema = resolveOutputSchema(o);

    const stream = session.stream({
      message,
      ...(context === undefined ? {} : { context }),
      ...(signal === undefined ? {} : { signal }),
    });

    let terminal: Output | undefined;
    try {
      for await (const event of stream) {
        if (signal?.aborted) return;
        if (PARTIAL_EVENTS.has(event.type)) {
          yield partial(patchOf(event));
        } else if (TOOL_CALL_EVENTS.has(event.type)) {
          yield toolCall(toolNameOf(event));
        } else if (TERMINAL_EVENTS.has(event.type)) {
          // Born Untrusted via makeOutput — NO trusted/bypass path; the §58 gate clears it downstream.
          const plan = planOf(event);
          const validation = await schema["~standard"].validate(plan);
          if (validation.issues) throw new Error("The agent plan failed the requested output schema.");
          terminal = makeOutput({ plan, schema });
        }
        // Unknown event classes are ignored (forward-compatible with newer /eve/v1 event types).
      }
    } finally {
      // Only a one-shot render owns its session. Durable handles outlive a turn.
      if (!bound) await session.end?.();
    }

    // Aborted mid-stream: do NOT surface a final the runtime could mistake for completion (C1).
    if (signal?.aborted) return;
    if (terminal !== undefined) {
      yield final(terminal);
    }
  }

  return {
    async generate(p: Prompt, o?: GenOpts): Promise<Output> {
      // Defined via stream so there is ONE translation path (FR-003: equivalent in kind).
      let result: Output | undefined;
      for await (const delta of run(p, o)) {
        if (delta.kind === "final") result = delta.output;
      }
      if (result === undefined) {
        throw new Error(
          "@ever-zero/plugin-runtime-eve: the Eve turn produced no terminal result (the /eve/v1 stream " +
            "ended without a turn-complete/result event, or the turn was aborted).",
        );
      }
      return result;
    },
    stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
      return run(p, o);
    },
  };
}
