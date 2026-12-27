/**
 * 037 materialize engine — the per-step + per-retry observability seam (T040, FR-011/FR-012).
 * @ever-zero/runtime · packages/runtime/src/materialize/observe.ts
 *
 * Role: a MINIMAL, ABSENT-SAFE emit seam the driver + eval-gate fire a structured `Event` through at
 * each pipeline step (manifest → gather → cache → generate → eval verdict → policy → write → provenance)
 * and each bounded AI retry/fallback, so heal/fallback rates + the correction trail are first-class —
 * not silent (FR-011, FR-012). The seam is the `{ name, emit }` ObservabilityContribution shape
 * (`@ever-zero/core`, accumulated on `ObservabilityPoint` in `@ever-zero/plugin`); it ALSO accepts a bare
 * `(event) => void` so a test/host can wire a closure. ABSENT-SAFE: when no observer is wired, nothing
 * fires and the pipeline runs unchanged (strictly additive). A throwing observer is contained — an
 * observability sink MUST NOT fail a materialization (mirrors the parallel `observe` phase).
 *
 * Vendor-free: reuses the `@ever-zero/core` `Event` shape only; no model SDK / guest runtime / vendor.
 */

import type { Event } from "@ever-zero/core";

/** The accepted observer shapes: the `{ name, emit }` contribution OR a bare emit closure. */
export type MaterializeObserver =
  | { readonly name?: string; readonly emit: (event: Event) => void }
  | ((event: Event) => void);

/**
 * Build a contained emit function from an optional observer. Returns a no-op when none is wired
 * (absent-safe), and swallows a throwing observer so an observability sink never fails a
 * materialization (FR-011 — observability is a side effect, never a gate).
 */
export function makeEmit(observe: MaterializeObserver | undefined): (event: Event) => void {
  if (observe === undefined) return () => {};
  const sink = typeof observe === "function" ? observe : observe.emit;
  return (event: Event): void => {
    try {
      sink(event);
    } catch {
      /* an observability sink MUST NOT fail a materialization (FR-011). */
    }
  };
}

/**
 * Stamp a step event with a stable `ns`/`step`/`target` shape + any extra fields, then emit it.
 *
 * ADDITIVE (050 FR-026, NFR-010): each step event also carries the typed `LogEvent` keys
 * (`kind: 'log'`, `level: 'info'`, `source: 'runtime'`, `message`) on the SAME open `Event` bag —
 * extra keys existing consumers already tolerate — so a logs sink (`@ever-zero/plugin-logs`) persists
 * the runtime's own step events into the default local store with ZERO config (a fresh `/logs` is
 * non-empty), while every other observer sees the unchanged `ns`/`step`/`target`/`at` shape. The
 * default level is the conservative `'info'` (Principle 5 — a severity is never fabricated); a
 * caller-supplied `level`/`message` in `extra` wins via the trailing spread.
 */
export function emitStep(
  emit: (event: Event) => void,
  step: string,
  target: string,
  extra: Record<string, unknown> = {},
): void {
  emit({
    ns: "materialize",
    step,
    target,
    at: new Date().toISOString(),
    kind: "log",
    level: "info",
    source: "runtime",
    message: `materialize ${step} ${target}`,
    ...extra,
  });
}
