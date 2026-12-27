/**
 * The RendererPlugin / RendererRegistry seam (output-mode lowering, FR-001/008/009).
 *
 * Feature 018-output-modes. Mirrors
 * docs/specs/018-output-modes/contracts/renderer-plugin.contract.ts. A renderer plugin lowers the ONE
 * IR to a concrete target; exactly one wins per (mode, subMode). The registry is the render-kit
 * extension-point surface (§32/§48): `kit-html` registers `site` (+ the inert HTML base for
 * `app`), while `render-islands-solid` / `render-rsc-react` / `mobile-capacitor` register against
 * the same mechanism in their own plugins.
 *
 * These are INTERFACES + a small default registry — the lowering seam, per the task scope. The
 * concrete `site` lowering lives in ../renderer/renderer.ts.
 */

import type { UIPlan } from "../ir/ir-types.js";
import type {
  AppSubMode,
  HydrationLevel,
  MaturityStatus,
  OutputMode,
} from "./output-mode.js";

/** A resolved route carrying its effective output mode (E5). */
export interface ResolvedRoute {
  /** Stable, addressable, shareable, crawlable URL (FR-012, Constitution §11). */
  readonly url: string;
  readonly globalMode: OutputMode;
  readonly override?: OutputMode;
  /** = override ?? globalMode (Q3 open). */
  readonly effectiveMode: OutputMode;
  readonly subMode?: AppSubMode;
}

/** Input to a lowering: the one IR + the resolved route (FR-001, FR-007, FR-008). */
export interface LowerInput {
  readonly plan: UIPlan;
  readonly route: ResolvedRoute;
}

/** A node the plan marked interactive, to hydrate under the policy gate (NFR-007). */
export interface IslandRef {
  readonly nodeId: string;
  /** Compiled by server-side Oxc (§61, §9.3) — never raw model code to the client. */
  readonly moduleId: string;
}

/** Capacitor native-shell handle for `mobile` (wraps the web build; §61). */
export interface NativeShellArtifact {
  readonly platform: "ios" | "android";
  readonly webBuildRef: string;
}

/** The output of a lowering (E4). */
export interface LowerResult {
  /** Indexable HTML projection (FR-012, NFR-004). Present for site & app. */
  readonly html?: string;
  /** Empty for `site`; for `app` only plan-marked nodes (NFR-006). */
  readonly islands?: readonly IslandRef[];
  /** Present for `mobile` (native shell wrap). */
  readonly shell?: NativeShellArtifact;
}

/** The provider a renderer plugin fills (RendererRef semantics, §72.4). */
export interface RendererPlugin {
  /** The output mode this renderer serves. One provider wins per mode/environment. */
  readonly mode: OutputMode;
  /** Sub-mode for `app` only (islands default | rsc opt-in). */
  readonly subMode?: AppSubMode;
  /** Hydration this target produces. */
  readonly hydration: HydrationLevel;
  /** Author-visible maturity (FR-013). */
  readonly maturity: MaturityStatus;
  /**
   * Lower the one plan to this target. MUST be deterministic for fixed input (NFR-001).
   * MUST NOT ship ungated generated code to the client or use iframes (NFR-007, §6).
   */
  lower(input: LowerInput): LowerResult | Promise<LowerResult>;
}

/** A registered output target's author-visible maturity read-out (FR-013, §61 "Honest status"). */
export interface RendererMaturityEntry {
  readonly mode: OutputMode;
  readonly subMode?: AppSubMode;
  readonly hydration: HydrationLevel;
  readonly maturity: MaturityStatus;
}

/** The render-kit extension-point registry surface (§32/§48). */
export interface RendererRegistry {
  /** Register a renderer provider against the render-kit extension point. */
  register(plugin: RendererPlugin): void;
  /**
   * Resolve the renderer for an effective mode. Behavior when no provider is found, or the matched
   * provider is experimental/unshipped, is `[NEEDS CLARIFICATION: Q1]` — here we return `undefined`
   * and leave the policy to the caller (the runtime serves a safe fallback).
   */
  lookup(mode: OutputMode, subMode?: AppSubMode): RendererPlugin | undefined;
  /**
   * The author-visible MATURITY read-out for every registered output target (FR-013, §61 "author-
   * visible maturity status per target"). Returns one `{mode, subMode?, hydration, maturity}` per
   * registered renderer, sorted by `mode[:subMode]` for a stable listing. Read-only: surfacing the
   * `maturity` an author needs to see (e.g. in `0 targets`) — it changes no lowering behaviour.
   */
  rendererMaturity(): RendererMaturityEntry[];
}

/** A minimal in-memory registry keyed by `mode[:subMode]`. One wins per key (§32). */
export function createRendererRegistry(): RendererRegistry {
  const byKey = new Map<string, RendererPlugin>();
  const keyOf = (mode: OutputMode, subMode?: AppSubMode): string =>
    subMode ? `${mode}:${subMode}` : mode;

  return {
    register(plugin: RendererPlugin): void {
      byKey.set(keyOf(plugin.mode, plugin.subMode), plugin);
    },
    lookup(mode: OutputMode, subMode?: AppSubMode): RendererPlugin | undefined {
      // Exact (mode, subMode) match first; fall back to the bare-mode default.
      return byKey.get(keyOf(mode, subMode)) ?? byKey.get(mode);
    },
    rendererMaturity(): RendererMaturityEntry[] {
      return [...byKey.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([, plugin]) => ({
          mode: plugin.mode,
          ...(plugin.subMode ? { subMode: plugin.subMode } : {}),
          hydration: plugin.hydration,
          maturity: plugin.maturity,
        }));
    },
  };
}
