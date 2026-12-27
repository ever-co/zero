/**
 * Output-mode types + Zod schema + resolution seam (site / app / mobile).
 *
 * Feature 018-output-modes. The author-facing setting "how interactive the output is" (§61
 * Table 32; §46 Listing 17 `output: site  # 'app' | 'mobile'`). Mirrors
 * docs/specs/018-output-modes/contracts/output-mode.schema.ts and data-model.md.
 *
 * This file is the LOWERING SEAM as interfaces: the OutputMode union, its hydration level, the
 * per-route resolver, and the `RendererPlugin`/`RendererRegistry` shapes a renderer fills. The
 * default `site` lowering is in ../renderer; `app`(islands/rsc) and `mobile` register through the
 * SAME mechanism with no core change (FR-009, Constitution §8).
 */

import { z } from "zod";

/** The three author-facing output modes (FR-002). */
export const OutputModeSchema = z.enum(["site", "app", "mobile"]);
export type OutputMode = z.infer<typeof OutputModeSchema>;

/** Optional `app` sub-mode: islands (Solid, default) vs full/RSC (React). */
export const AppSubModeSchema = z.enum(["islands", "rsc"]);
export type AppSubMode = z.infer<typeof AppSubModeSchema>;

/** Global form in ever.yml: `output: site`. Default `site` (Table 32 "Site (default)"). */
export const GlobalOutputSchema = OutputModeSchema.default("site");

/** Per-route override (FR-003). */
export const RouteOutputOverrideSchema = z
  .object({
    mode: OutputModeSchema,
    subMode: AppSubModeSchema.optional(),
  })
  .partial({ subMode: true });
export type RouteOutputOverride = z.infer<typeof RouteOutputOverrideSchema>;

/** How interactive the lowered output is — the second axis (§61, E3). */
export type HydrationLevel = "none" | "islands" | "full";

/** Author-visible production-readiness (FR-013, §61 "Honest status"). */
export type MaturityStatus =
  | "mvp"
  | "pragmatic-first"
  | "first-class"
  | "experimental";

/**
 * Resolve the effective mode for a route from the global setting + an optional override.
 * Intended precedence `override?.mode ?? global` (Q3 open in spec); subMode rides the override.
 */
export function resolveOutputMode(
  global: OutputMode,
  override?: RouteOutputOverride,
): { mode: OutputMode; subMode?: AppSubMode } {
  return override
    ? { mode: override.mode, ...(override.subMode ? { subMode: override.subMode } : {}) }
    : { mode: global };
}

/** The hydration level a (mode, subMode) pair lowers to (E3 validation table). */
export function hydrationFor(mode: OutputMode, subMode?: AppSubMode): HydrationLevel {
  if (mode === "site") return "none";
  if (mode === "app") return subMode === "rsc" ? "full" : "islands";
  // mobile inherits the web build's level; the kit-html web base is inert → "none".
  return "none";
}
