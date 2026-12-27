/**
 * @ever-zero/export-core — LOCAL 042 `ExportReport` placeholder (046-export-adapters).
 *
 * Role: 042 (`0 export <target>` verb + its `ExportReport`/`ExportVerb`) is NOT yet landed — there
 * is no `0 export` command in `apps/cli` and no `ExportReport` exported from any package. The
 * vendored contract's `ExportAdapterReport extends ExportReport`, so the family needs the export-side
 * fields NOW. This is a MINIMAL placeholder carrying only the fields the export adapters actually
 * populate. When 042 lands, ITS `ExportReport` is authoritative and this placeholder is replaced by
 * a re-export — ADDITIVE, never breaks (the export-side field set is a subset of 042's).
 *
 * FR/CON: FR-002 (the honest export record), NFR-004 (the adapter owns no engine — it only reports),
 *   CON-002 (the 042 ordering dependency, handled by a local placeholder + a scripted CLI fake).
 */

import type { FidelityMap } from "@ever-zero/core";

/**
 * The minimal export-side outcome record (a placeholder for 042's `ExportReport`). Carries NO
 * artifact bytes — it points at where the artifacts were written (OUTSIDE the data repo) and how
 * trustworthy/lossy they are. `gated` is true ONLY after BOTH gates (eval + policy) cleared every
 * artifact (P6). `committed` is true only when the opt-in commit leg ran (default cache-only, P10).
 */
export interface ExportReport {
  /** The materialization-target id the run exported to (a named external id for export adapters). */
  readonly target: string;
  /** The output directory the artifacts were written to — ALWAYS outside the data repo (P1). */
  readonly outDir: string;
  /** The target-relative artifact paths that were produced (no bytes — a pointer record). */
  readonly artifacts: readonly string[];
  /** The honest per-element fidelity for THIS run (037's `FidelityMap`). */
  readonly fidelity: FidelityMap;
  /** True ONLY after BOTH the eval gate and the policy gate cleared every artifact (P6). */
  readonly gated: boolean;
  /** True only when the opt-in commit leg ran (default false — cache-only, P10). */
  readonly committed: boolean;
}
