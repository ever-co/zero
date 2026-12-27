/**
 * `0 shadow promote <route...>` — cut route(s) over to Ever Zero, origin as fallback; mutation routes
 * are NEVER auto-promoted (FR-024; feature 014; §71.3 line 4970).
 *
 * Modeled as variadic `routes: string[]` (the table says `<route>`, the §71.3 transcript shows
 * `0 shadow promote /products /product/*` — multiple args + a glob; Clarification 6).
 *
 * ELIGIBILITY GATE (tasks.md T044a; FR-011/FR-023): before a route is recorded as a cut-over it must
 * clear the @ever-zero/shadow `CutoverController.isEligible` bar — its latest parity must meet the cut-over
 * bar AND (if the bar requires it) the route must be bound to a data source (R3). A below-bar route is
 * REFUSED (reported under `refused`), never cut over. The mutation exclusion (`isMutationRoute`) runs
 * FIRST and is unchanged; the gate is the ADDITIVE second guard. When no `CutoverController` is wired
 * (the surface-only path, no runtime store), the gate is skipped and the prior surface behavior holds —
 * so the verb degrades cleanly until the @ever-zero/shadow runtime store is resolved (T042).
 */

import { Args } from "@oclif/core";
import { createCutoverController, createShadowStorage, type ShadowStorage } from "@ever-zero/shadow";
import { resolveShadowRuntime } from "../../ops/shadow-runtime.js";
import {
  CUTOVER_BAR_DEFAULT,
  type CutoverBar,
  type CutoverController,
  type LearnedRoute,
  type ParityScore,
} from "@ever-zero/core/shadow";
import { EverCommand } from "../../base-command.js";
import type { CommandContext } from "../../kernel-bridge.js";
import type { VerbResult } from "../../contracts.js";
import { resolveAuthor } from "../../author.js";

/** A cut-over record (shadow.contract.ts `Cutover`). Origin retained as fallback; reversible. */
export interface Cutover {
  routePattern: string;
  promotedAt: string;
  promotedBy: string;
  originFallback: true;
  reversible: true;
}

/** A route the eligibility gate REFUSED (below the parity bar / unbound): reported, never cut over. */
export interface RefusedPromotion {
  routePattern: string;
  /** Why it was refused — the controller's own eligibility message (e.g. "does not clear the bar"). */
  reason: string;
}

/**
 * The eligibility gate `0 shadow promote` consults before recording a cut-over (T044a). When present,
 * `controller.promote` enforces `isEligible` (latest parity ≥ bar AND bound-if-required, R2/R3) and
 * REFUSES a below-bar / mutation route. When `null` (no runtime store wired — the surface-only path),
 * the gate is skipped and the prior surface behavior holds.
 */
export interface ShadowPromoteGate {
  readonly controller: CutoverController;
  readonly storage: ShadowStorage;
  readonly tenantId: string;
}

/**
 * A mutation (side-effecting POST) route is never cut over via replay (FR-024). This is a
 * conventional-path heuristic; the authoritative classifier is the @ever-zero/shadow Learner, which is
 * default-deny. A route flagged here is reported under `excludedMutations`, never promoted.
 *
 * @example isMutationRoute("/checkout")   // true
 * @example isMutationRoute("/account/settings") // true
 * @example isMutationRoute("/products")    // false
 */
export function isMutationRoute(route: string): boolean {
  // Conventional mutation paths; the real classifier is the @ever-zero/shadow Learner (default-deny).
  return /\b(cart|checkout|login|logout|signup|account|order|payment)\b/i.test(route);
}

export default class ShadowPromote extends EverCommand {
  static override summary =
    "Cut route(s) over to Ever Zero, origin as fallback; mutation routes never cut over.";
  static override description =
    "Promotes the matched, parity-passing route(s) so visitors are served the Ever Zero render with the " +
    "origin retained as a reversible fallback. A mutation (side-effecting POST) route is NEVER " +
    "auto-promoted (FR-024) — it is reported under `excludedMutations`. A route that has not cleared " +
    "the parity cut-over bar is REFUSED (reported under `refused`), never cut over (FR-011/FR-023).";
  static override examples = [
    "0 shadow promote /products            # promote a single route",
    "0 shadow promote /products /product/*  # promote several (globs allowed)",
  ];
  static override strict = false; // variadic routes
  static override args = {
    route: Args.string({ description: "route pattern(s) to promote (variadic; globs allowed)", required: true }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { argv } = await this.parse(ShadowPromote);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const routes = (argv as unknown[]).filter(
      (a): a is string => typeof a === "string" && a.length > 0,
    );
    if (routes.length === 0) {
      return this.fail({ error: "usage", hint: "0 shadow promote <route> [<route>...]" }, 2);
    }

    const promotedBy = resolveAuthor();
    const at = new Date().toISOString();
    const cutovers: Cutover[] = [];
    const excludedMutations: string[] = [];
    const refused: RefusedPromotion[] = [];

    // The eligibility gate (T044a). When a runtime store is wired, `controller.promote` enforces the
    // parity bar (R2/R3) + the mutation refusal (FR-013) and stamps the real `promotedAt`. When null
    // (surface-only path, no store), the gate is skipped and the prior surface behavior holds.
    const gate = await this.resolveGate(ctx);

    for (const route of routes) {
      if (isMutationRoute(route)) {
        excludedMutations.push(route); // NEVER auto-promoted (FR-024).
        continue;
      }

      if (gate !== null) {
        // GATED path (T044a/FR-011/FR-023): require CutoverController.isEligible (parity bar met AND
        // bound, if required) before promoting. The controller refuses a below-bar/unbound route — we
        // surface that as a `refused` entry rather than recording a cut-over. The origin is retained
        // as fallback and the URL preserved by the controller (FR-012/NFR-006); reversible via `demote`.
        try {
          const cutover = await gate.controller.promote(route, promotedBy);
          cutovers.push({
            routePattern: cutover.routePattern,
            promotedAt: cutover.promotedAt,
            promotedBy: cutover.promotedBy,
            originFallback: true,
            reversible: true,
          });
        } catch (err) {
          // Below-bar / unbound / mutation-by-classifier → refused, never cut over. The controller's
          // message names the reason (bar/eligibility/mutation) so the operator sees WHY.
          refused.push({ routePattern: route, reason: messageOf(err) });
        }
        continue;
      }

      // SURFACE-ONLY path (no runtime store wired yet): record the cut-over with the shipped shape. The
      // parity gate is enforced once the @ever-zero/shadow runtime store is resolved (T042). Origin retained
      // as fallback; URL preserved (NFR-006); reversible via `demote`.
      cutovers.push({ routePattern: route, promotedAt: at, promotedBy, originFallback: true, reversible: true });
    }

    // The result shape is ADDITIVE: the shipped `cutovers` + `excludedMutations` are unchanged; `refused`
    // is the new eligibility-gate arm (empty on the surface-only path, so existing consumers are intact).
    return this.ok({ phase: "shadow:promote", cutovers, excludedMutations, refused });
  }

  /**
   * Resolve the eligibility gate `0 shadow promote` enforces before recording a cut-over (T044a). A
   * protected seam: a test injects a real `CutoverController` over an in-memory store pre-seeded with a
   * route catalog + parity series (the SAME `createShadowStorage` + `createCutoverController` the
   * @ever-zero/shadow tests drive) to exercise the below-bar REFUSAL path, exactly as `commands/shadow/index.ts`
   * injects a loopback origin via its `learn` seam.
   *
   * INTEGRATION (T044a/T044): the shipped path now resolves the booted @ever-zero/shadow plugin's
   * `ShadowRuntime` bundle from `ctx.resolved` via the `ShadowRuntimeRef` token and builds the gate over
   * its durable store + owner-configured `CutoverBar`, so `0 shadow promote` enforces the REAL parity
   * bar against observed traffic (a below-bar route is REFUSED). Token-resolved only (NFR-008); pairs
   * with the runtime branch (T042). When no `shadow` plugin is bound (boot skipped / not selected), it
   * returns `null` so the verb degrades CLEANLY to its prior surface behavior (records the cut-over with
   * no parity gate) — additive, never a failure.
   */
  protected resolveGate(ctx: CommandContext): Promise<ShadowPromoteGate | null> {
    const bundle = resolveShadowRuntime(ctx);
    if (bundle) {
      // GATED path: the booted plugin's durable store + its owner-configured bar. The controller
      // enforces isEligible (parity bar met AND bound-if-required) and refuses a below-bar route.
      return Promise.resolve({
        controller: bundle.cutoverController(),
        storage: bundle.storage,
        tenantId: bundle.tenantId,
      });
    }
    // No shadow plugin bound → no gate (prior surface behavior). A test overrides this to return a
    // real controller + a seeded store.
    return Promise.resolve(null);
  }
}

/** A non-throwing helper to build a gate from a pre-seeded store (used by the seam + tests). */
export function buildPromoteGate(opts: {
  storage: ShadowStorage;
  tenantId: string;
  bar?: CutoverBar;
}): ShadowPromoteGate {
  const bar: CutoverBar = opts.bar ?? CUTOVER_BAR_DEFAULT;
  const controller = createCutoverController({ storage: opts.storage, tenantId: opts.tenantId, bar });
  return { controller, storage: opts.storage, tenantId: opts.tenantId };
}

/** Read a thrown value's message defensively (the controller throws `Error`s with named reasons). */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Re-exported so a test can build a seeded store/route without re-importing the plugin directly. */
export { createShadowStorage };
export type { LearnedRoute, ParityScore };
