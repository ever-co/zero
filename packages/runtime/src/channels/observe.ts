/**
 * 038 channels — the per-step, absent-safe inbound observability seam.
 * @ever-zero/runtime · packages/runtime/src/channels/observe.ts
 *
 * A MINIMAL, ABSENT-SAFE emit seam the inbound path fires a structured `Event` through at each step
 * (receive -> authenticate -> verify -> normalize -> gate -> bridge.handle -> reply), so auth
 * rejections, verify rejections, and gate decisions are first-class, not silent. Mirrors
 * `materialize/observe.ts`: accepts the `{ name, emit }` ObservabilityContribution shape OR a bare
 * `(event) => void` closure; ABSENT-SAFE (no observer wired => nothing fires, the path runs
 * unchanged, strictly additive); a throwing observer is contained (an observability sink MUST NOT
 * fail an inbound turn).
 *
 * Vendor-free: reuses the @ever-zero/core `Event` shape only — no model SDK / guest runtime / vendor.
 *
 * FR/CON: FR-008 (the gate decision is observable, never silent); CON-001 native-generic.
 */

import type { Event } from "@ever-zero/core";

/** The accepted observer shapes: the `{ name, emit }` contribution OR a bare emit closure. */
export type ChannelObserver =
  | { readonly name?: string; readonly emit: (event: Event) => void }
  | ((event: Event) => void);

/**
 * Build a contained emit function from an optional observer. Returns a no-op when none is wired
 * (absent-safe), and swallows a throwing observer so an observability sink never fails an inbound
 * turn (FR-008 — observability is a side effect, never a gate).
 */
export function makeChannelEmit(observe: ChannelObserver | undefined): (event: Event) => void {
  if (observe === undefined) return () => {};
  const sink = typeof observe === "function" ? observe : observe.emit;
  return (event: Event): void => {
    try {
      sink(event);
    } catch {
      /* an observability sink MUST NOT fail an inbound turn (FR-008). */
    }
  };
}

/**
 * Stamp an inbound step event with a stable `ns`/`step`/`channel` shape + any extra fields.
 *
 * ADDITIVE (050 FR-026, NFR-010): like the materialize `emitStep`, each event also carries the
 * typed `LogEvent` keys (`kind: 'log'`, `level: 'info'`, `source: 'runtime'`, `message`) on the
 * same open `Event` bag so a logs sink persists channel steps with zero config; a caller-supplied
 * `level`/`message` in `extra` wins via the trailing spread (Principle 5 — conservative default).
 */
export function emitChannelStep(
  emit: (event: Event) => void,
  step: string,
  channel: string,
  extra: Record<string, unknown> = {},
): void {
  emit({
    ns: "channels",
    step,
    target: channel,
    at: new Date().toISOString(),
    kind: "log",
    level: "info",
    source: "runtime",
    message: `channels ${step} ${channel}`,
    ...extra,
  });
}
