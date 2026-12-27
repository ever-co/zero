/**
 * @ever-zero/plugin-runtime-flue · map.ts — pi-ai turn ↔ Ever Zero `Output`/`Delta` mapping.
 *
 * Role (044, FR-011/FR-012): map one in-process Flue (pi-ai) turn to Ever Zero's structured `Output`
 *   (born `Untrusted`) and map Flue stream events to `Delta` (text → `partial`, tool → `tool-call`,
 *   done → `final`). Pure, vendor-free helpers consumed by `run/in-process.ts`; no Flue type leaks
 *   into a @ever-zero/core surface (NFR-003 — no `@flue/*` import here; the engine stays opaque `unknown`).
 *
 * Implemented (T026). Pure + deterministic.
 */

import { makeOutput, partial, toolCall, final } from "@ever-zero/core";
import type { Output, Delta, Prompt, GenOpts, PlanNode, StandardSchema } from "@ever-zero/core";

/** A permissive carrier schema so the mapped Output is well-formed (the host re-validates downstream). */
const FLUE_TURN_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-plugin-runtime-flue",
    validate: (value: unknown) => ({ value }),
  },
};

/** The opaque finished-turn shape the in-process engine yields (Flue stays opaque — no @flue type). */
interface FlueTurnResult {
  readonly type?: string;
  readonly output?: unknown;
}

/** Map an Ever Zero prompt + options to the in-process Flue turn input (opaque to core). */
export function toPiInput(p: Prompt, o?: GenOpts): unknown {
  return { prompt: p, seed: o?.seed, providerOptions: o?.providerOptions };
}

/**
 * Map a completed Flue turn result to a born-`Untrusted` Ever Zero `Output`. The turn's payload becomes the
 * `props` of a typed plan node — a structured plan, never free-form markup/prose (FR-002/FR-004). The
 * Output is born `Untrusted` (via `makeOutput`) and stays so until the policy gate clears it (P6).
 */
export function toOutputPayload(turn: unknown): Output {
  const t = (turn ?? {}) as FlueTurnResult;
  const plan: PlanNode = {
    type: "FlueTurn",
    props: { output: t.output ?? null },
    children: [],
  };
  return makeOutput({ plan, schema: FLUE_TURN_SCHEMA });
}

/** The opaque Flue stream-event shape (Flue stays opaque — no `@flue/*` type imported). */
interface FlueStreamEvent {
  readonly type?: string;
  readonly text?: string;
  readonly name?: string;
  readonly output?: unknown;
}

/**
 * Map one Flue stream event to an Ever Zero `Delta`:
 *   - `text`  → `partial` (incremental text patch toward the Output);
 *   - `tool`  → `tool-call` (one observable bounded-loop tool invocation; §16b.3);
 *   - `done`  → `final` (the terminal delta carrying the complete Output).
 * Any unrecognized event is mapped to a `partial` (never silently dropped, never a spurious `final`).
 */
export function toDelta(event: unknown): Delta {
  const e = (event ?? {}) as FlueStreamEvent;
  switch (e.type) {
    case "tool":
      return toolCall(e.name ?? "");
    case "done":
      return final(toOutputPayload(e));
    case "text":
      return partial({ text: e.text ?? "" });
    default:
      return partial({ event: e });
  }
}
