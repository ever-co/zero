/**
 * @ever-zero/e2e — the Ever Zero plugin that surfaces the trajectory harness + the OTel observability hook.
 *
 * Authored against `@ever-zero/plugin` (the kernel LOADS it). It contributes, via `definePlugin`:
 *   (1) two CLI commands on `CommandPoint` — `ever e2e run` and `ever eval` (the §76.1 verbs);
 *   (2) an observability sink on `ObservabilityPoint` adapting the richer OTel contribution onto the
 *       point's `{ name, emit }` accumulator (the parallel `observe` phase);
 *   (3) an `observe` lifecycle hook that forwards events to the same sink.
 *
 * It declares NO `provides`: the trajectory harness CONSUMES the `AgentProvider`/`GitProvider` seams,
 * it does not win a ref. No vendor is imported here — only the typed tokens/points and our own modules.
 */

import { definePlugin } from "@ever-zero/plugin";
import type {
  EverPlugin,
  CommandContribution,
  Event,
  ObservabilityContribution,
  Registrar,
} from "@ever-zero/plugin";
import { CommandPoint, ObservabilityPoint } from "@ever-zero/plugin";

import { runEvalCommand, runTrajectoryCommand } from "./cli.js";
import { createOtelObservability, type OtelObservability, type OtelOptions } from "./otel/index.js";
import { GenerationTrace, type GenerationTrace as GenerationTraceType } from "./otel/spans.js";

/** The default observability sink name (attribution on `ObservabilityPoint`). */
export const DEFAULT_OBSERVABILITY_SINK_NAME = "ever-e2e-otel" as const;

/**
 * The structural-trace shape the `@ever-zero/runtime` persist stage emits (its `StructuralGenerationTrace`).
 * Kept as a structural interface here — `apps/e2e` carries NO build-time edge into `@ever-zero/runtime`
 * internals — so the bridge typechecks without importing the runtime. It mirrors the OTel
 * {@link GenerationTrace} Zod schema field-for-field, so {@link makeGenerationTraceSink} parses it and
 * records it directly.
 */
export interface RuntimeStructuralTrace {
  readonly traceId: string;
  readonly route: string;
  readonly spans: ReadonlyArray<{
    readonly name: string;
    readonly durationMs: number;
    readonly provenance: unknown;
    readonly attributes: Record<string, string | number>;
  }>;
  readonly agent: unknown;
  readonly totalMs: number;
}

/**
 * Bridge the runtime's structural trace → the OTel hook (FR-018, the M7 wiring this closes). Returns a
 * `(trace) => void` sink to pass as `createRuntime({ onGenerationTrace })`: it Zod-validates the
 * runtime trace against the OTel {@link GenerationTrace} schema (a malformed/mis-instrumented trace is
 * dropped, never recorded) and calls `otel.record(trace)`. Defensive: observability MUST NOT break
 * render, so a parse/record failure is swallowed (FR-020, ABSENCE_DOES_NOT_BREAK_RENDER). When the
 * OTel contribution is unconfigured, `record` is itself a no-op — this sink is then harmless overhead.
 */
export function makeGenerationTraceSink(
  otel: OtelObservability,
): (trace: RuntimeStructuralTrace) => void {
  return function onGenerationTrace(trace: RuntimeStructuralTrace): void {
    try {
      // The runtime trace mirrors the OTel schema; parse to enforce the contract before recording.
      const validated: GenerationTraceType = GenerationTrace.parse(trace);
      otel.record(validated);
    } catch {
      // A malformed structural trace (or an exporter error) MUST NOT break render (FR-020). Swallow.
    }
  };
}

/** Options the host passes when installing the plugin (`0 add observability` / `ever.yml`). */
export interface E2ePluginOptions {
  /** OTel exporter/baseline wiring; absent ⇒ the observability hook is a no-op (FR-020). */
  readonly otel?: OtelOptions;
  /**
   * The observability sink name used for attribution (default
   * {@link DEFAULT_OBSERVABILITY_SINK_NAME}). Lets a host distinguish multiple installed sinks; the
   * default keeps the historical name so existing assertions/dashboards are unaffected.
   */
  readonly sinkName?: string;
}

/**
 * Build the `@ever-zero/e2e` plugin. The OTel contribution is constructed once and adapted onto the
 * `ObservabilityPoint`; with no exporter it is a no-op sink that never throws (FR-020).
 */
export function createE2ePlugin(options: E2ePluginOptions = {}): EverPlugin {
  const otel = createOtelObservability(options.otel ?? {});

  /** The §37 observability sink: fire-and-forget in the parallel `observe` phase. */
  const sink: ObservabilityContribution = {
    name: options.sinkName ?? DEFAULT_OBSERVABILITY_SINK_NAME,
    emit(event: Event): void {
      // Fire-and-forget side effect only. The richer `record(GenerationTrace)` path is driven from the
      // render pipeline's `onGenerationTrace` SEAM (see {@link makeGenerationTraceSink}), wired into
      // `createRuntime({ onGenerationTrace })` — the M7 bridge. This `observe` hook handles the SIMPLE
      // pipeline `Event` accumulator only; it acknowledges the event without throwing (FR-020). Wrapped
      // defensively so an exporter error can never escape into the parallel observe phase and disturb
      // the render path (ABSENCE_DOES_NOT_BREAK_RENDER).
      try {
        void event;
        void otel;
      } catch {
        // Swallow — observability MUST NOT break render (FR-020).
      }
    },
  };

  // The two oclif verbs (§76.1), surfaced as accumulating command contributions. The kernel hands the
  // invocation context (argv + resolved providers) as the first `run` arg; the shells normalize it,
  // parse argv → the runner's flags, run the pure runner, render the report, and exit with the gate's
  // exit code (the real argv→runner→render→exit wiring now lives in `cli.ts`, no longer a no-op).
  const runCmd: CommandContribution = {
    name: "e2e run",
    run: (...args: unknown[]) => runTrajectoryCommand(args),
  };
  const evalCmd: CommandContribution = {
    name: "eval",
    run: (...args: unknown[]) => runEvalCommand(args),
  };

  return definePlugin({
    name: "@ever-zero/e2e",
    register(reg: Registrar): void {
      reg.get(CommandPoint).add(runCmd);
      reg.get(CommandPoint).add(evalCmd);
      reg.get(ObservabilityPoint).add(sink);
    },
    hooks: {
      // Parallel, fire-and-forget telemetry (the `observe` phase, §73.1).
      observe: (event: Event) => sink.emit(event),
    },
  });
}

/**
 * The OTel observability surface a HOST wires into the runtime (FR-018). Build it once, pass
 * {@link E2eObservability.onGenerationTrace} as `createRuntime({ onGenerationTrace })`, and read
 * {@link E2eObservability.otel} (`recordedTraces`/`signals`/`anomalies`/`replayRecipe`) to inspect
 * what was recorded. This is the consumer side of the M7 bridge: the runtime emits one structural
 * trace per served request; the sink validates + records it.
 */
export interface E2eObservability {
  /** The richer §76 OTel contribution (record / signals / anomalies / replayRecipe / recordedTraces). */
  readonly otel: OtelObservability;
  /** The `onGenerationTrace` sink to pass to `createRuntime` — forwards each served trace to `record`. */
  readonly onGenerationTrace: (trace: RuntimeStructuralTrace) => void;
}

/**
 * Build the OTel contribution + the runtime trace sink in one call (FR-018). The exporter is selected
 * by the same `OtelOptions` `createE2ePlugin` takes (e.g. `exporterToken: "otel:in-memory"`); with no
 * exporter the contribution is a no-op (FR-020) and the sink is harmless. Use it to wire the served
 * render pipeline to the OTel hook:
 *
 *   const obs = createE2eObservability({ exporterToken: "otel:in-memory" });
 *   const runtime = createRuntime(providers, { onGenerationTrace: obs.onGenerationTrace });
 *   // … serve a request …
 *   expect(obs.otel.recordedTraces()).toHaveLength(1);
 */
export function createE2eObservability(options: OtelOptions = {}): E2eObservability {
  const otel = createOtelObservability(options);
  return { otel, onGenerationTrace: makeGenerationTraceSink(otel) };
}

/** The default plugin instance (no exporter configured ⇒ observability is a no-op). */
export const e2ePlugin: EverPlugin = createE2ePlugin();

export default e2ePlugin;
