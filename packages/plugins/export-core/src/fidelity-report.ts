/**
 * @ever-zero/export-core — the per-run `FidelityReport` builder + human/machine renderers.
 *
 * Role: turn an adapter's honest {@link AdapterFidelity} (plus the produced-artifact set) into a
 * per-run report that NAMES what was carried (`full`), downgraded (`partial`), and dropped (`absent`)
 * — and WHY. An unexpressible element appears as a DROP with a reason; it is NEVER silently omitted
 * (the honesty contract). Renders in both a human-readable form (`0 export` surfaces it) and a stable
 * machine-readable JSON form (tooling/CI consume it).
 *
 * FR/CON: FR-009 (honest fidelity), FR-010 (a dropped element is surfaced with a reason), NFR-002
 *   (honesty), NFR-008 (a malformed/lossy outcome fails loudly, never silently), acceptance #7/#7b/#13.
 */

import type { Event } from "@ever-zero/core";
import type { AdapterFidelity, ElementFidelity, ExportTargetId } from "./contracts.js";
import type { ExportReport } from "./export-report.js";

/** The per-run fidelity report — the honest carried/downgraded/dropped partition + the artifacts. */
export interface FidelityReport {
  readonly target: ExportTargetId;
  readonly label: string;
  /** Elements the target expresses fully. */
  readonly carried: readonly ElementFidelity[];
  /** Elements the target expresses only partially (each carries a reason). */
  readonly downgraded: readonly ElementFidelity[];
  /** Elements the target cannot express at all (each carries a reason — never silently dropped). */
  readonly dropped: readonly ElementFidelity[];
  /** The target-relative artifact paths produced this run (no bytes — a pointer record). */
  readonly artifacts: readonly string[];
}

/** Inputs to {@link buildFidelityReport}. */
export interface BuildFidelityReportInput {
  readonly target: ExportTargetId;
  readonly label: string;
  readonly fidelity: AdapterFidelity;
  readonly artifacts: readonly string[];
}

/** Build the per-run report by partitioning the adapter's honest element grades. */
export function buildFidelityReport(input: BuildFidelityReportInput): FidelityReport {
  const carried: ElementFidelity[] = [];
  const downgraded: ElementFidelity[] = [];
  const dropped: ElementFidelity[] = [];
  for (const e of input.fidelity.elements) {
    if (e.level === "full") carried.push(e);
    else if (e.level === "partial") downgraded.push(e);
    else dropped.push(e);
  }
  return {
    target: input.target,
    label: input.label,
    carried: Object.freeze(carried),
    downgraded: Object.freeze(downgraded),
    dropped: Object.freeze(dropped),
    artifacts: Object.freeze([...input.artifacts]),
  };
}

/** Render one element line as `element: level — note` (the note omitted only for `full`). */
function line(e: ElementFidelity): string {
  return e.note ? `  - ${e.element}: ${e.level} — ${e.note}` : `  - ${e.element}: ${e.level}`;
}

/**
 * Render the report human-readably. Always names the dropped/downgraded elements with their reason
 * so a lossy export is honest at a glance (FR-010, acceptance #7/#7b).
 */
export function renderFidelityReportHuman(report: FidelityReport): string {
  const out: string[] = [];
  out.push(`Export fidelity — ${report.label} (${report.target})`);
  out.push(`Artifacts: ${report.artifacts.length === 0 ? "(none)" : report.artifacts.join(", ")}`);
  out.push(`Carried (full): ${report.carried.length}`);
  for (const e of report.carried) out.push(line(e));
  out.push(`Downgraded (partial): ${report.downgraded.length}`);
  for (const e of report.downgraded) out.push(line(e));
  out.push(`Dropped (absent): ${report.dropped.length}`);
  for (const e of report.dropped) out.push(line(e));
  return out.join("\n");
}

/** Render the report as stable machine-readable JSON (sorted keys, 2-space) — tooling/CI consume it. */
export function renderFidelityReportMachine(report: FidelityReport): string {
  const payload = {
    target: report.target,
    label: report.label,
    artifacts: [...report.artifacts],
    carried: report.carried.map((e) => ({ element: e.element, level: e.level })),
    downgraded: report.downgraded.map((e) => ({ element: e.element, level: e.level, note: e.note })),
    dropped: report.dropped.map((e) => ({ element: e.element, level: e.level, note: e.note })),
  };
  return JSON.stringify(payload, null, 2);
}

/* ─────────────────────────────────────────── observability (T037, FR-011/FR-012) */

/**
 * The accepted observer shapes — the `ObservabilityContribution`-shaped `{ name?, emit }` sink (the
 * `ObservabilityPoint` accumulates these in @ever-zero/plugin) OR a bare `(event) => void` closure (so a
 * test/host can wire a plain function). Mirrors the 037 `MaterializeObserver` shape verbatim so the
 * export reporter and the materialize engine speak the SAME `Event` vocabulary.
 */
export type ExportObserver =
  | { readonly name?: string; readonly emit: (event: Event) => void }
  | ((event: Event) => void);

/**
 * Build a CONTAINED emit function from an optional observer. Returns a no-op when none is wired
 * (ABSENT-SAFE — export runs unchanged), and swallows a throwing sink so an observability side
 * effect NEVER fails an export (FR-011; mirrors 037 `observe.ts` `makeEmit`).
 */
export function makeExportEmit(observe: ExportObserver | undefined): (event: Event) => void {
  if (observe === undefined) return () => {};
  const sink = typeof observe === "function" ? observe : observe.emit;
  return (event: Event): void => {
    try {
      sink(event);
    } catch {
      /* an observability sink MUST NOT fail an export (FR-011). */
    }
  };
}

/** Stamp an export observability event with a stable `ns`/`step`/`target` shape + extra fields. */
function emitExportStep(
  emit: (event: Event) => void,
  step: string,
  target: ExportTargetId,
  extra: Record<string, unknown> = {},
): void {
  emit({ ns: "export", step, target, at: new Date().toISOString(), ...extra });
}

/**
 * Fire the per-export + per-element + fidelity-summary observability for one finished run, so WHICH
 * target, the per-element strategy/level, and the fidelity summary are first-class events — not
 * silent (FR-009/FR-010/FR-011/FR-012). Emits, in order:
 *   - one `export` step event (the target + label + artifact count),
 *   - one `element` event per graded element (its level + reason),
 *   - one `fidelity` summary event (carried/downgraded/dropped counts).
 * ABSENT-SAFE and contained — a missing or throwing sink never affects the export (NFR-008).
 */
export function emitExportObservability(
  observe: ExportObserver | undefined,
  report: FidelityReport,
): void {
  const emit = makeExportEmit(observe);
  emitExportStep(emit, "export", report.target, {
    label: report.label,
    artifacts: report.artifacts.length,
  });
  const all: readonly ElementFidelity[] = [
    ...report.carried,
    ...report.downgraded,
    ...report.dropped,
  ];
  for (const e of all) {
    emitExportStep(emit, "element", report.target, {
      element: e.element,
      level: e.level,
      ...(e.note ? { note: e.note } : {}),
    });
  }
  emitExportStep(emit, "fidelity", report.target, {
    carried: report.carried.length,
    downgraded: report.downgraded.length,
    dropped: report.dropped.length,
  });
}

/**
 * Build a NAMED `ObservabilityContribution`-shaped `{ name, emit }` reporter that forwards every
 * `Event` to a downstream sink, CONTAINED (a throwing downstream sink never propagates, FR-011). An
 * adapter contributes this on the `ObservabilityPoint`; the host wires the real downstream sink.
 */
export function exportReporter(
  name: string,
  sink: (event: Event) => void,
): { readonly name: string; readonly emit: (event: Event) => void } {
  const emit = makeExportEmit(sink);
  return { name, emit };
}

/* ─────────────────────────────────────────── bi-modal export OUTCOME (T038, NFR-008) */

/** A produced artifact, narrowed to its pointer + the strategy 037 used to render it (no bytes). */
export interface OutcomeArtifact {
  /** The target-relative artifact path produced this run. */
  readonly path: string;
  /** The 037 generation strategy that produced it (`deterministic` | `copy` | `ai`). */
  readonly strategy: "deterministic" | "copy" | "ai";
}

/** Inputs to {@link buildExportOutcome}. */
export interface BuildExportOutcomeInput {
  readonly target: ExportTargetId;
  readonly label: string;
  /** The output directory the artifacts were written to — ALWAYS outside the data repo (P1). */
  readonly outDir: string;
  readonly fidelity: AdapterFidelity;
  /** The produced-artifact set with each artifact's render strategy. */
  readonly artifacts: readonly OutcomeArtifact[];
  /** True ONLY after BOTH the eval gate and the policy gate cleared every artifact (P6). */
  readonly gated: boolean;
  /** True only when the opt-in commit leg ran (default false — cache-only, P10). */
  readonly committed: boolean;
}

/**
 * The bi-modal export OUTCOME — the SINGLE record `0 export` projects two ways (NFR-008). It carries
 * the produced-artifact list (path + strategy), the gate verdicts, and the embedded
 * {@link FidelityReport}. {@link renderExportOutcomeHuman}/{@link renderExportOutcomeMachine} are two
 * projections of THIS data — never a second export-only representation. `toReport()` projects it into
 * the 042-shaped {@link ExportReport} (the placeholder until 042 lands).
 */
export interface ExportOutcome {
  readonly target: ExportTargetId;
  readonly label: string;
  readonly outDir: string;
  readonly artifacts: readonly OutcomeArtifact[];
  readonly gated: boolean;
  readonly committed: boolean;
  /** The embedded per-run fidelity report (the SAME data in both projections). */
  readonly report: FidelityReport;
  /** Project into the 042-shaped `ExportReport` (the local placeholder until 042 lands). */
  toReport(): ExportReport;
}

/** Build the single bi-modal {@link ExportOutcome} from a finished run. */
export function buildExportOutcome(input: BuildExportOutcomeInput): ExportOutcome {
  const report = buildFidelityReport({
    target: input.target,
    label: input.label,
    fidelity: input.fidelity,
    artifacts: input.artifacts.map((a) => a.path),
  });
  const artifacts = Object.freeze([...input.artifacts]);
  const fidelityMap = input.fidelity.toFidelityMap();
  return {
    target: input.target,
    label: input.label,
    outDir: input.outDir,
    artifacts,
    gated: input.gated,
    committed: input.committed,
    report,
    toReport(): ExportReport {
      return {
        target: input.target,
        outDir: input.outDir,
        artifacts: artifacts.map((a) => a.path),
        fidelity: fidelityMap,
        gated: input.gated,
        committed: input.committed,
      };
    },
  };
}

/**
 * Render the outcome human-readably — names the produced artifacts WITH their strategy, the gate
 * verdict, and the fidelity report (drops + reasons). A projection of the SAME outcome (NFR-008).
 */
export function renderExportOutcomeHuman(outcome: ExportOutcome): string {
  const out: string[] = [];
  out.push(`Export — ${outcome.label} (${outcome.target}) → ${outcome.outDir}`);
  out.push(`Gate: ${outcome.gated ? "gated (cleared)" : "NOT gated"}; committed: ${outcome.committed}`);
  out.push(`Artifacts (${outcome.artifacts.length}):`);
  for (const a of outcome.artifacts) out.push(`  - ${a.path} [${a.strategy}]`);
  out.push("");
  out.push(renderFidelityReportHuman(outcome.report));
  return out.join("\n");
}

/** Render the outcome as stable machine-readable JSON — the SAME artifacts/verdict/drops (NFR-008). */
export function renderExportOutcomeMachine(outcome: ExportOutcome): string {
  const payload = {
    target: outcome.target,
    label: outcome.label,
    outDir: outcome.outDir,
    gated: outcome.gated,
    committed: outcome.committed,
    artifacts: outcome.artifacts.map((a) => ({ path: a.path, strategy: a.strategy })),
    fidelity: {
      carried: outcome.report.carried.map((e) => ({ element: e.element, level: e.level })),
      downgraded: outcome.report.downgraded.map((e) => ({
        element: e.element,
        level: e.level,
        note: e.note,
      })),
      dropped: outcome.report.dropped.map((e) => ({
        element: e.element,
        level: e.level,
        note: e.note,
      })),
    },
  };
  return JSON.stringify(payload, null, 2);
}
