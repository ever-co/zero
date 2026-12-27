/**
 * @ever-zero/provider-ai-sdk · stream.ts — the partial-object stream adapter (FR-011, NFR-007, §60).
 *
 * Synthesized regions stream in as the model produces them so the projector renders KNOWN FIELDS
 * of a half-arrived plan without blocking (low TTFB, §60). This maps the AI SDK v6 partial-object
 * stream → the adapter's {@link StreamChunk} (and the core's `Delta`): `partial-object` deltas,
 * interleaved `tool-call`/`tool-result` loop events, ending in a terminal `final` validated Output
 * — or an `error`. On error/exhaustion ANY already-streamed partial is INVALIDATED: the stream
 * ends WITHOUT a `final` the runtime could mistake for completion (edge case, data-model §4).
 *
 * AI SDK v6 surface (verified, not stale memory): `streamText({ ..., output: Output.object(...) })`
 * exposes `result.experimental_partialOutputStream` (async-iterable partial objects) and
 * `result.fullStream` (tool-call/tool-result/finish parts). `result.experimental_output` resolves
 * the final typed object. We do not assume property names beyond these v6 docs shapes.
 */

import { partial as coreDelta, toolCall as coreToolCall, final as coreFinal, makeOutput } from "@ever-zero/core";
import type { Delta, Output, StandardSchema } from "./tokens.js";
import type { StructuredOutput } from "./output.js";
import type { LoopEvent } from "./tool-loop.js";

/** Adapter stream chunk (contracts/agent-provider.ts StreamChunk). `TPlan` is the kit plan type. */
export type StreamChunk<TPlan = unknown> =
  | { kind: "partial-object"; value: Partial<TPlan> }
  | { kind: "tool-call"; tool: string; args: unknown }
  | { kind: "tool-result"; tool: string; result: unknown }
  | { kind: "final"; output: StructuredOutput<TPlan> }
  | { kind: "error"; error: { code: string; message: string; fatal: boolean } };

/** Map a loop event to its stream chunk. */
export function loopEventToChunk<TPlan>(event: LoopEvent): StreamChunk<TPlan> {
  return event.kind === "tool-call"
    ? { kind: "tool-call", tool: event.tool, args: event.args }
    : { kind: "tool-result", tool: event.tool, result: event.result };
}

/** Wrap a half-arrived plan snapshot as a `partial-object` chunk (parse-and-heal input, §60). */
export function partialChunk<TPlan>(value: Partial<TPlan>): StreamChunk<TPlan> {
  return { kind: "partial-object", value };
}

/**
 * Lower an adapter {@link StreamChunk} to the core's vendor-free `Delta` (the surface
 * `AgentProvider.stream` actually yields). `partial-object` and `tool-result` become a
 * `{ kind: "partial", patch }`; a `tool-call` (a real bounded-loop invocation, §16b.3) becomes the
 * core's `{ kind: "tool-call", name }` so a consumer (e.g. the 017 trajectory recorder) can COUNT
 * tool calls for the §9.1 anti-thrash budget — the patch still carries the full args for a partial
 * consumer that reads it. The terminal validated Output becomes `{ kind: "final", output }`. On
 * `error` we DO NOT emit a `final` — the agent throws/rejects the iterator instead so the runtime
 * never mistakes a failed stream for completion (output.ts §3 rule; core Delta contract).
 *
 * `schema` brands the final payload's `Output` (the core requires the validated schema on it).
 */
export function chunkToDelta<TPlan>(
  chunk: StreamChunk<TPlan>,
  schema: StandardSchema<unknown>,
): Delta | undefined {
  switch (chunk.kind) {
    case "partial-object":
      return coreDelta({ partialPlan: chunk.value });
    case "tool-call":
      // A real tool invocation: surface the countable core `tool-call` delta (additive — replaces the
      // prior opaque `partial`, which dropped the call on the floor for any counting consumer).
      return coreToolCall(chunk.tool);
    case "tool-result":
      return coreDelta({ toolResult: { tool: chunk.tool, result: chunk.result } });
    case "final":
      return coreFinal(toCoreOutput(chunk.output, schema));
    case "error":
      // The agent surfaces errors by rejecting the iterator (never a fabricated `final`).
      return undefined;
  }
}

/** Brand a validated {@link StructuredOutput} as the core's `Output` (a typed UI plan, never markup). */
export function toCoreOutput<TPlan>(
  output: StructuredOutput<TPlan>,
  schema: StandardSchema<unknown>,
): Output {
  return makeOutput({
    // The kit plan IS the UI-plan / IR node tree the RenderEngine later lowers (output.ts §3).
    plan: output.plan as never,
    schema,
  });
}
