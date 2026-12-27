/**
 * `Output` (the structured UI plan / IR) and `Delta`.
 * @ever-zero/core · packages/core/src/agent/output.ts
 *
 * The typed, validated result of generation: a plan / intermediate representation the model
 * emits INTO, never free-form markup or prose. The shared unit both `generate` and `stream`
 * converge on (FR-002/FR-003/FR-004; §58/§75.3).
 *
 * `Output` is abstract here — described against Standard Schema, NOT bound to the concrete
 * json-render catalog. That catalog is feature 004 behind the `RenderEngine`; importing it
 * here would stop feature 004 swapping the engine without touching core (D4; FR-016;
 * plan "Output abstraction boundary is load-bearing").
 *
 * `Output` is `Untrusted<>`: the runtime validates against `schema` and the policy gate clears
 * it before anything renders (NFR-007; §75.3 VALIDATE; Appendix F).
 */

import type { StandardSchema } from "../schema/standard-schema.js";
import type { Untrusted } from "../untrusted.js";
import { brandUntrusted } from "../untrusted.js";

/**
 * The abstract UI-plan / IR node. The CONCRETE catalog (json-render component kit) is feature
 * 004 behind `RenderEngine` — NOT imported here, keeping the core catalog-agnostic (D4; FR-016).
 *  - `type` must resolve in the resolved component kit (feature 004).
 *  - `props` is validated against that kit's schema for `type` (kept `unknown` in core).
 */
export interface PlanNode {
  readonly type: string;
  readonly props: unknown;
  readonly children?: readonly PlanNode[];
}

/** The inner (unbranded) shape of an {@link Output}. */
export interface OutputPayload {
  /** The structured UI plan / IR the RenderEngine later lowers (feature 004). Never markup. */
  readonly plan: PlanNode;
  /** The schema the plan was validated against — the validator is swappable (FR-013). */
  readonly schema: StandardSchema<unknown>;
  // readonly provenance?: readonly SourceRef[]; // OPEN: clarification C3 — provenance on Output vs grounding only
}

/**
 * The single sanctioned final result of generation. `Untrusted<>` by construction —
 * probabilistic *planning* is allowed, probabilistic *final output* is not (FR-004; NFR-002).
 */
export type Output = Untrusted<OutputPayload>;

/**
 * Incremental stream events. Partials carry an opaque patch toward the Output (AI SDK 6
 * `Output.object` partial-object streaming, Appendix L.2); the terminal `final` carries the
 * complete `Output` equivalent in kind to `generate`'s result (FR-003; Acceptance #2).
 *
 * An aborted/failed stream MUST NOT surface a `final` the runtime could mistake for completion
 * (Edge case; open clarification C1) — the adapter signals termination some other way (e.g. by
 * throwing / rejecting the iterator), never by emitting a `final` it did not actually produce.
 *
 * The OPTIONAL `tool-call` delta surfaces ONE observable tool invocation from the bounded render
 * loop (§16b.3): when an adapter drives a plan→act→observe loop it MAY emit `{ kind: "tool-call",
 * name }` per step so a consumer (e.g. the 017 trajectory recorder) can count tool calls for the
 * §9.1 anti-thrash budget WITHOUT the loop being exposed as a method on the surface. It is purely
 * additive: a pure deterministic template-fill render emits none, and a stream that never emits one
 * behaves exactly as before. `tool-call` is NEVER terminal — the stream still ends in one `final`.
 */
export type Delta =
  | { readonly kind: "partial"; readonly patch: unknown }
  | { readonly kind: "tool-call"; readonly name: string }
  | { readonly kind: "final"; readonly output: Output };

/** Construct a branded {@link Output} from a raw payload (helper for adapters). */
export function makeOutput(payload: OutputPayload): Output {
  return brandUntrusted(payload);
}

/** Construct a `partial` {@link Delta}. */
export function partial(patch: unknown): Delta {
  return { kind: "partial", patch };
}

/** Construct a `tool-call` {@link Delta} — one observable tool invocation from the bounded loop (§16b.3). */
export function toolCall(name: string): Delta {
  return { kind: "tool-call", name };
}

/** Construct the terminal `final` {@link Delta}. */
export function final(output: Output): Delta {
  return { kind: "final", output };
}

/** Discriminator guard: is this the terminal delta carrying the complete Output? */
export function isFinal(
  delta: Delta,
): delta is { kind: "final"; output: Output } {
  return delta.kind === "final";
}

/** Discriminator guard: is this an incremental `partial` delta? */
export function isPartial(
  delta: Delta,
): delta is { kind: "partial"; patch: unknown } {
  return delta.kind === "partial";
}

/** Discriminator guard: is this a `tool-call` delta (one observable bounded-loop tool invocation)? */
export function isToolCall(
  delta: Delta,
): delta is { kind: "tool-call"; name: string } {
  return delta.kind === "tool-call";
}

/**
 * Structural guard that an arbitrary value is a {@link Delta} — a `partial` (with a `patch`), a
 * `tool-call` (with a `name`), or a `final` (with an `output`). Lets a stream consumer validate
 * untyped events before narrowing with {@link isFinal} / {@link isPartial} / {@link isToolCall}.
 */
export function isDelta(value: unknown): value is Delta {
  if (typeof value !== "object" || value === null) return false;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === "partial") return "patch" in (value as object);
  if (kind === "tool-call") return typeof (value as { name?: unknown }).name === "string";
  if (kind === "final") return "output" in (value as object);
  return false;
}

/**
 * Structural guard that a value is a plausible {@link PlanNode} (has `type`/`props`) and NOT a
 * raw string of markup/prose. Used by the conformance suite to assert FR-002/FR-004 at runtime.
 */
export function isPlanNode(value: unknown): value is PlanNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string" &&
    "props" in value
  );
}

/**
 * Structural guard that a value is a plausible {@link OutputPayload} (or {@link Output}, which is
 * the same shape with a type-only brand): a structured {@link PlanNode} `plan` plus a present
 * `schema` carrier. Asserts a generation result is a typed plan, never free-form markup/prose
 * (FR-002/FR-004) — the runtime form of {@link Output}'s contract.
 */
export function isOutputPayload(value: unknown): value is OutputPayload {
  return (
    typeof value === "object" &&
    value !== null &&
    isPlanNode((value as { plan?: unknown }).plan) &&
    (value as { schema?: unknown }).schema != null
  );
}
