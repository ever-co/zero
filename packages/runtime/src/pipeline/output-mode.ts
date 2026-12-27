/**
 * Output-mode resolution (018-output-modes, FR-003/FR-010): the author's `output:` setting → the
 * effective {@link OutputModeSelection} for a route, passed to {@link RenderEngine.lower} at Project.
 *
 * The runtime owns ONLY the resolution policy (global + per-route override, longest-prefix matched);
 * the render kit owns the mode→renderer mapping (via `RenderEngine.lower`) and the mode VOCABULARY.
 * So this module keeps modes as bare strings (Constitution P8 / §75.3) and never imports a kit. The
 * precedence is `override?.mode ?? global` (mirrors `@ever-zero/kit-html`'s `resolveOutputMode`, Q3).
 *
 * Grounding: §61 (output modes), 018-output-modes FR-003 (per-route override) / FR-010 (mode selects
 * the lowering target). Nothing invented — the resolution mirrors the kit's documented seam.
 */

import type { OutputModeSelection } from "../providers.js";

/** A per-route output-mode override (FR-003): the mode (and optional sub-mode) for matching routes. */
export interface RouteOutputModeOverride {
  mode: string;
  subMode?: string;
}

/** The declarative output-mode config: a global mode + optional per-route overrides (§61, FR-003). */
export interface OutputModeConfig {
  /** The global output mode (e.g. "site" | "app" | "mobile"). */
  mode: string;
  /** An optional sub-mode for the global mode. */
  subMode?: string;
  /** Per-route overrides, longest-prefix matched. */
  routes?: Record<string, RouteOutputModeOverride>;
}

/**
 * Resolve the effective output mode for a route from the global setting + an optional per-route
 * override. Resolution is longest-prefix (like the cache PolicyResolver): an override declared for
 * "/app" applies to "/app/x" unless the latter declares its own. The override wins over the global
 * (`override?.mode ?? global`). Entries are pre-sorted longest-first at construction so a hot-path
 * lookup is a single early-returning scan.
 */
export class OutputModeResolver {
  private readonly global: OutputModeSelection;
  /** Per-route overrides pre-sorted by descending pattern length for early-return longest-prefix. */
  private readonly byLengthDesc: ReadonlyArray<readonly [pattern: string, sel: OutputModeSelection]>;

  constructor(config: OutputModeConfig) {
    this.global = normalize(config.mode, config.subMode);
    const entries: [string, OutputModeSelection][] = [];
    for (const [route, override] of Object.entries(config.routes ?? {})) {
      entries.push([route, normalize(override.mode, override.subMode)]);
    }
    this.byLengthDesc = entries.sort((a, b) => b[0].length - a[0].length);
  }

  /** The effective {@link OutputModeSelection} for a route (exact/longest-prefix override, else global). */
  modeFor(route: string): OutputModeSelection {
    for (const [pattern, sel] of this.byLengthDesc) {
      if (route === pattern || route.startsWith(`${pattern}/`)) return sel;
    }
    return this.global;
  }
}

/** Build a normalized selection, omitting `subMode` when absent (so two equal modes compare equal). */
function normalize(mode: string, subMode?: string): OutputModeSelection {
  return subMode ? { mode, subMode } : { mode };
}
