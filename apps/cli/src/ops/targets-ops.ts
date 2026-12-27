/**
 * ops/targets-ops — assemble the author-facing OUTPUT-TARGET maturity read-out for `0 targets`.
 * §61/FR-013 (018-output-modes): "author-visible maturity status per target."
 *
 * The render kit declares a `maturity` on every renderer it registers (`site`, `app:islands`, and any
 * `app:rsc` / `mobile` a sibling plugin hardens against the SAME registry, FR-009/FR-014). Until now
 * that status sat on the plugin object only — there was no author-facing surface to read it. This op
 * is that surface's deterministic, read-only ASSEMBLER: given the kit's registry read-out (the
 * structural `{ mode, subMode?, hydration, maturity }[]` from `RendererRegistry.rendererMaturity()`),
 * it produces the author-facing `0 targets` report — sorted, labelled, honest. It is the targets-mode
 * twin of `status-ops.assembleStatus` (read-only, creds-free, machine-readable).
 *
 * DECOUPLING (Principle 8 / §75.3): this op never imports a render kit. The maturity entries arrive as
 * a STRUCTURAL value so the CLI stays kit-agnostic — the `0 targets` command sources them from the
 * default render kit (`@ever-zero/kit-html`'s `createDefaultRendererRegistry().rendererMaturity()`), but a
 * host wiring a different kit passes that kit's read-out through unchanged. The op adds nothing to and
 * changes nothing about lowering behaviour; it only SURFACES the maturity an author needs to see.
 */

/** One registered output target's author-visible status — structurally the kit's `RendererMaturityEntry`. */
export interface RendererTargetEntry {
  /** The output mode this renderer serves (`site` | `app` | `mobile` in `@ever-zero/kit-html`). */
  readonly mode: string;
  /** The `app` sub-mode (`islands` default | `rsc`), when the target carries one. */
  readonly subMode?: string;
  /** How interactive the lowered output is (`none` | `islands` | `full`). */
  readonly hydration: string;
  /** Author-visible production-readiness (`mvp` | `pragmatic-first` | `first-class` | `experimental`). */
  readonly maturity: string;
}

/** One row of the author-facing `0 targets` listing. */
export interface TargetReportRow {
  /** The addressable target key the author selects via `output:` — `mode` or `mode:subMode`. */
  readonly target: string;
  readonly mode: string;
  readonly subMode?: string;
  readonly hydration: string;
  readonly maturity: string;
  /**
   * TRUE when this target is production-ready enough to depend on (`first-class` or `pragmatic-first`).
   * An `mvp` / `experimental` target is honestly flagged false so the author sees the "honest status"
   * (§61) before they set `output:` to it — this is the whole point of the FR-013 surface.
   */
  readonly ready: boolean;
}

/** The full read-only report `0 targets` returns (machine-readable, FR-030). */
export interface TargetsReport {
  /** Every registered output target + its author-visible maturity, sorted by `target`. */
  readonly targets: readonly TargetReportRow[];
  /** Total number of registered output targets. */
  readonly count: number;
  /** The default target an author gets when they set no `output:` (the bare `site` mode, Table 32). */
  readonly defaultTarget: string;
}

/** The maturity statuses that are "ready to depend on" (vs the honest `mvp` / `experimental` flag). */
const READY_MATURITIES: ReadonlySet<string> = new Set(["first-class", "pragmatic-first"]);

/** The addressable target key an author sets via `output:` — `mode` or `mode:subMode`. */
function targetKey(entry: RendererTargetEntry): string {
  return entry.subMode ? `${entry.mode}:${entry.subMode}` : entry.mode;
}

/**
 * ASSEMBLE the author-facing output-target report from a render kit's maturity read-out (FR-013).
 * Deterministic + read-only: the rows are sorted by `target` for a stable listing and each row carries
 * the honest `ready` flag derived from its declared maturity. Surfacing the maturity — it changes no
 * lowering behaviour. An empty read-out (no kit / no renderers) yields an empty, honest report.
 */
export function assembleTargets(entries: readonly RendererTargetEntry[]): TargetsReport {
  const targets: TargetReportRow[] = entries
    .map((e) => ({
      target: targetKey(e),
      mode: e.mode,
      ...(e.subMode ? { subMode: e.subMode } : {}),
      hydration: e.hydration,
      maturity: e.maturity,
      ready: READY_MATURITIES.has(e.maturity),
    }))
    .sort((a, b) => (a.target < b.target ? -1 : a.target > b.target ? 1 : 0));

  return {
    targets,
    count: targets.length,
    // The author's default when `output:` is unset is the bare `site` mode (Table 32 "Site (default)").
    defaultTarget: "site",
  };
}
