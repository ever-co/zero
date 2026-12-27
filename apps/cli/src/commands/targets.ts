/**
 * `0 targets` — list the registered OUTPUT TARGETS + their author-visible maturity (FR-013, 018).
 * Read-only. The author-facing surface for the "honest status per target" (§61): which `output:`
 * modes the render kit ships, how interactive each lowers (hydration), and how production-ready it is
 * (maturity) — so the author can see at a glance whether `output: app` is `first-class` or still `mvp`
 * BEFORE they depend on it.
 *
 * The read-out comes from the DEFAULT render kit (`@ever-zero/kit-html`): its renderer registry declares a
 * `maturity` per target, and `rendererMaturity()` is the read-only accessor over the registered set.
 * `targets-ops.assembleTargets` (kit-agnostic, structural) turns that into the sorted machine-readable
 * report. Read-only + creds-free: no kernel boot, no model, no repo gate — `0 targets` answers the same
 * everywhere because the shipped targets are a property of the installed kit, not the repo.
 */

import { createDefaultRendererRegistry } from "@ever-zero/kit-html";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { assembleTargets, type RendererTargetEntry } from "../ops/targets-ops.js";
import { collectDeclaredRenderers } from "../render-targets.js";

export default class Targets extends EverCommand {
  static override summary = "List the output targets the render kit ships + their maturity.";
  static override description =
    "Read-only listing of every registered output target (the `output:` modes — `site`, `app`, …), " +
    "how interactive each lowers (hydration), and its author-visible maturity (FR-013, §61 \"honest " +
    "status per target\"). Machine-readable so another agent can discover the available targets " +
    "(FR-030). Creds-free: no model, no kernel boot — the targets are a property of the installed kit.";
  static override examples = ["0 targets"];

  /** A read-only kit read-out — no kernel boot needed (the targets do not depend on the repo). */
  protected override requiresBoot = false;

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    // SOURCE OF TRUTH: the default render kit's registry declares each target's maturity. The accessor
    // is read-only over the already-registered set — surfacing the status an author needs, not changing
    // any lowering. A host wiring a different kit swaps the read-out source with no change to the op.
    const registry = createDefaultRendererRegistry();

    // OPT-IN TARGETS (004/018 FR-009/FR-013 — the W7 close-out): also enumerate the renderer plugins the
    // author DECLARED in ever.yml `plugins:` (e.g. `@ever-zero/render-react` → `app:rsc`, `@ever-zero/render-mobile`
    // → `mobile`). Each declared renderer is harvested and registered against the SAME registry, so its
    // honest maturity (`experimental`/`pragmatic-first`) shows up in `0 targets` right after `0 add
    // render-react`. ADDITIVE: a project that declares no renderer plugins leaves the registry as the
    // default `site` + `app:islands` set, so the read-out is byte-identical to before. Best-effort: a
    // declared-but-uninstalled renderer is warned + skipped (never fatal) by collectDeclaredRenderers.
    const declared = await collectDeclaredRenderers(ctx.config);
    for (const renderer of declared) registry.register(renderer);

    const entries = registry.rendererMaturity() as RendererTargetEntry[];
    const report = assembleTargets(entries);
    return this.ok(report);
  }
}
