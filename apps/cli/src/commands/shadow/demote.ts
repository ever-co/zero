/**
 * `0 shadow demote <route>` — reverse a cut-over so the route returns to being served by the origin
 * (NFR-004; feature 014; §71.3 quickstart §5e; shadow.contract.ts `CutoverController.demote`; tasks.md
 * T056).
 *
 * A cut-over is ALWAYS reversible (the `Cutover.reversible:true` invariant). `0 shadow demote /products`
 * flips the route back off Ever Zero and onto the live origin — the exact inverse of `0 shadow promote`. The
 * route stays addressable at the SAME URL the whole time (NFR-006); only WHO serves it changes. This is
 * an owner action with no parity bar (you can always retreat to the origin) and writes nothing to the
 * data repo (Principle 1).
 *
 * It threads the @ever-zero/shadow `CutoverController.demote`, which returns the route to `eligible` (it
 * still cleared the bar, so the owner can re-promote without re-earning parity). Demoting a route that
 * is not cut over is a benign no-op (there is nothing to reverse). CREDS-FREE: the controller is driven
 * over the REAL @ever-zero/shadow store (in-memory unstorage) — no model, no network, no credential.
 */

import { Args } from "@oclif/core";
import {
  createShadowStorage,
  createCutoverController,
  type ShadowStorage,
} from "@ever-zero/shadow";
import { CUTOVER_BAR_DEFAULT, type CutoverBar, type CutoverController } from "@ever-zero/core/shadow";
import { resolveShadowRuntime } from "../../ops/shadow-runtime.js";
import { EverCommand } from "../../base-command.js";
import type { CommandContext } from "../../kernel-bridge.js";
import type { VerbResult } from "../../contracts.js";

/** The handles `0 shadow demote` reverses a cut-over through (the controller + the store it reads). */
export interface ShadowDemoteDeps {
  /** The tenant the demotion is scoped to (the store's isolation boundary, FR-015). */
  readonly tenantId: string;
  /** The @ever-zero/shadow runtime store the route catalog is read/written through. */
  readonly storage: ShadowStorage;
  /** The cut-over controller whose `demote` reverses the cut-over (NFR-004). */
  readonly controller: CutoverController;
}

export default class ShadowDemote extends EverCommand {
  static override summary =
    "Reverse a cut-over: return a route to being served by the live origin (the inverse of promote).";
  static override description =
    "Flips a cut-over route back off Ever Zero and onto the live origin (NFR-004). The route stays " +
    "addressable at the same URL (NFR-006); it returns to `eligible` so it can be re-promoted without " +
    "re-earning parity. Demoting a route that is not cut over is a benign no-op. Writes nothing to the " +
    "data repo (Principle 1).";
  static override examples = [
    "0 shadow demote /products   # return /products to the origin (reverse its cut-over)",
  ];
  static override args = {
    route: Args.string({ description: "the route pattern to demote back to the origin", required: true }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(ShadowDemote);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const route = typeof args.route === "string" ? args.route.trim() : "";
    if (route.length === 0) {
      return this.fail({ error: "usage", hint: "0 shadow demote <route>" }, 2);
    }

    const { tenantId, storage, controller } = await this.resolveDeps(ctx);

    // Read the route's state BEFORE demoting so the result can report whether anything was actually
    // reversed (a route that was never cut over demotes to a benign no-op — `wasCutover:false`).
    const before = (await storage.getRoutes(tenantId)).find((r) => r.routePattern === route);
    const wasCutover = before?.state === "cutover";

    // Reverse the cut-over (NFR-004). `demote` is idempotent: an unknown / not-cut-over route is a no-op.
    await controller.demote(route);

    const after = (await storage.getRoutes(tenantId)).find((r) => r.routePattern === route);
    return this.ok({
      phase: "shadow:demote",
      route,
      tenantId,
      // True only when the route was actually serving from Ever Zero and is now back on the origin.
      wasCutover,
      // The resulting route state (e.g. "eligible" after a real demote), or null if the route is unknown.
      state: after ? after.state : null,
      reversible: true,
    });
  }

  /**
   * Resolve the cut-over controller + store the demotion runs through. A protected seam so a test
   * injects an in-memory store pre-seeded with a cut-over route (the SAME `createShadowStorage` +
   * `createCutoverController` the plugin's own tests drive), mirroring how `commands/shadow/index.ts`
   * injects a loopback origin via its `learn` seam.
   *
   * INTEGRATION (T056/T044): the shipped path now resolves the booted @ever-zero/shadow plugin's
   * `ShadowRuntime` bundle from `ctx.resolved` via the `ShadowRuntimeRef` token and demotes against its
   * durable store (the SAME store the runtime branch's cut-over flipped), so `0 shadow demote` reverses
   * a REAL runtime cut-over. Token-resolved only (NFR-008); pairs with the runtime branch (T042). When
   * no `shadow` plugin is bound (boot skipped / not selected), it degrades CLEANLY to a fresh in-memory
   * controller (the prior surface behavior) — additive, never a failure.
   */
  protected resolveDeps(ctx: CommandContext): Promise<ShadowDemoteDeps> {
    const bundle = resolveShadowRuntime(ctx);
    if (bundle) {
      // Reverse the cut-over on the booted plugin's durable store (the SAME store the runtime flipped).
      return Promise.resolve({
        tenantId: bundle.tenantId,
        storage: bundle.storage,
        controller: bundle.cutoverController(),
      });
    }
    // No shadow plugin bound → the prior surface behavior (a fresh in-memory controller).
    const tenantId = "default";
    const storage = createShadowStorage({ tenantId });
    const bar: CutoverBar = CUTOVER_BAR_DEFAULT;
    const controller = createCutoverController({ storage, tenantId, bar });
    return Promise.resolve({ tenantId, storage, controller });
  }
}
