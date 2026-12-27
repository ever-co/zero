/**
 * `0 traffic rollup` — roll up recorded per-route demand into the committed `.ever/traffic/` summary
 * (012 FR-002/003/004; §8.1, §76.6).
 *
 * As Ever Zero serves, the runtime records per-route demand; ON A SCHEDULE this verb rolls it up into a
 * versioned, diffable `TrafficArtifact` and writes it BACK into the data repo as
 * `.ever/traffic/summary@<date>.json` + `latest.json` — the artifact the build/warm prebaker reads to
 * rank + bake the head. The summary is DATA, never code (Principle 1); the git COMMIT of the written
 * file rides `0`'s existing git data-plane.
 *
 * CREDS-FREE BY CONSTRUCTION: rolling up + writing is a purely local operation over an in-memory
 * `TrafficRecorder` (the runtime's real engine) and local disk — no model, no network, no DB
 * (`assertCommittedOnly` is re-asserted in the op). The result reports the written paths + the top
 * routes by demand for an at-a-glance review.
 */

import { EverCommand } from "../../base-command.js";
import type { CommandContext } from "../../kernel-bridge.js";
import type { VerbResult } from "../../contracts.js";
import { runTrafficRollup, type TrafficRollupDeps } from "../../ops/traffic-rollup-op.js";

export default class TrafficRollup extends EverCommand {
  static override summary =
    "Roll up per-route demand into the committed .ever/traffic/ summary (the prebake signal).";
  static override description =
    "Rolls recorded per-route demand into a versioned, diffable TrafficArtifact and writes it back " +
    "under .ever/traffic/ as summary@<date>.json + latest.json — the committed summary the build/warm " +
    "prebaker reads to rank and bake the head (FR-002/003/004). Creds-free + local: no model, no " +
    "network, no DB. The summary is DATA (Principle 1); its git commit rides 0's git data-plane.";
  static override examples = [
    "0 traffic rollup        # roll up demand and write the dated summary + latest.json",
  ];

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const result = await runTrafficRollup(ctx.cwd, this.rollupDeps(ctx));
    return this.ok(result);
  }

  /**
   * The rollup dependencies (recorder / store / timestamp). A protected seam so a test injects a REAL
   * `TrafficRecorder` pre-seeded with served demand (the SAME engine the runtime accumulates into),
   * exactly as `0 shadow progress` injects a pre-seeded store via `loadProgressData`.
   *
   * The shipped default rolls up an EMPTY recorder (the write-back surface is real; the demand is
   * whatever the runtime accumulated). TODO(M2-integration): resolve the booted runtime's DURABLE
   * recorder from `ctx.resolved` (the `request:served` accumulator the runtime persisted) instead of
   * the empty default, so the shipped `0 traffic rollup` rolls up real served demand. Token-resolved
   * only — no direct vendor wiring (Principle 8). This pairs with the runtime's durable-recorder seam.
   */
  protected rollupDeps(ctx: CommandContext): TrafficRollupDeps {
    void ctx;
    return {};
  }
}
