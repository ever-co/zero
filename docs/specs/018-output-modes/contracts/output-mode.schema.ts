/**
 * Contract: Zod / Standard-Schema for the `output` config value.
 *
 * Feature: 018-output-modes
 * Traces to: §46 Listing 17 (`output: site  # 'app' | 'mobile'`); §61 Table 32.
 * Stack: Zod via Standard Schema (Appendix L Table 36 — "Kit schema: Zod via
 *        Standard Schema"). The validator stays swappable (Standard Schema).
 *
 * NOTE: This validates ONLY the `output` setting this feature relies on — the
 * ever.yml config system as a whole is owned by §46 (Out of Scope here).
 */

// AS-SHIPPED (2026-06): realized in `@ever-zero/kit-html` at `src/output-mode/output-mode.ts`.
// `OutputModeSchema`, `AppSubModeSchema`, `GlobalOutputSchema` (default 'site'),
// `RouteOutputOverrideSchema`, and `resolveOutputMode(global, override)` match this contract (the
// shipped `resolveOutputMode` omits `subMode` from its result when the override has none). The
// `ResolvedRenderingSchema` below is design-time only — as shipped the resolved route is the
// `ResolvedRoute` INTERFACE in `src/output-mode/renderer-plugin.ts` (not a Zod schema), and a
// companion `hydrationFor(mode, subMode?)` helper (spec FR-015) sits alongside `resolveOutputMode`.
import { z } from 'zod';

/** The three author-facing output modes (FR-002). */
export const OutputModeSchema = z.enum(['site', 'app', 'mobile']);
export type OutputMode = z.infer<typeof OutputModeSchema>;

/** Optional `app` sub-mode. Default `islands`; selection of `rsc`: [NEEDS CLARIFICATION: Q5]. */
export const AppSubModeSchema = z.enum(['islands', 'rsc']);
export type AppSubMode = z.infer<typeof AppSubModeSchema>;

/**
 * Global form (in ever.yml):  output: site            # shorthand string
 * Default is `site` (Table 32: "Site (default)").
 *
 * Behavior for an UNRECOGNIZED value (not in the enum): [NEEDS CLARIFICATION: Q2].
 * The schema rejects it by construction; whether the runtime refuses, warns, or
 * falls back is the open question.
 */
export const GlobalOutputSchema = OutputModeSchema.default('site');

/**
 * Per-route override (FR-003). Referenced by §46 but the conflict-resolution rule
 * vs. the global mode is unspecified: [NEEDS CLARIFICATION: Q3].
 */
export const RouteOutputOverrideSchema = z
  .object({
    mode: OutputModeSchema,
    subMode: AppSubModeSchema.optional(),
  })
  .partial({ subMode: true });
export type RouteOutputOverride = z.infer<typeof RouteOutputOverrideSchema>;

/**
 * Resolved rendering decision for a route (effective mode after override).
 * resolve(global, override) = override?.mode ?? global   (intended; see Q3).
 */
export const ResolvedRenderingSchema = z.object({
  url: z.string().min(1),
  effectiveMode: OutputModeSchema,
  subMode: AppSubModeSchema.optional(),
});
export type ResolvedRendering = z.infer<typeof ResolvedRenderingSchema>;

export function resolveOutputMode(
  global: OutputMode,
  override?: RouteOutputOverride,
): { mode: OutputMode; subMode?: AppSubMode } {
  // Intended precedence; final rule pending [NEEDS CLARIFICATION: Q3].
  return override
    ? { mode: override.mode, subMode: override.subMode }
    : { mode: global };
}
