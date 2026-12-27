/**
 * `0 compliance <show|kill|resume>` — the operator face of the ALWAYS-ON native risk-tier governance
 * ENGINE (039-risk-tiers; FR-012, FR-015, Principle 1).
 *
 *   0 compliance                      # (bare) show the resolved risk tier + posture + kill-switch state
 *   0 compliance show                 # same, explicit
 *   0 compliance kill --reason <r>    # engage the critical-tier kill-switch (deny-everything, audited)
 *   0 compliance resume               # clear the kill-switch (restore the tier disposition, audited)
 *
 * The verb READS the `GovernancePosture` the kernel resolved ONCE at boot (`ResolvedRuntime.posture`) —
 * it NEVER re-implements the engine. `kill`/`resume` engage/clear the kill-switch as a DECLARATIVE DATA
 * DIFF on ever.yml (`compliance.kill_switch.engaged`) — never code (Principle 1) — and drive the live
 * runtime kill-switch so the ACTIVE gate flips to deny-everything (the existing `denyAllGate`) WITHOUT a
 * redeploy (T045, FR-012); the engagement is an attributable `GovernanceEvent` (audited). All actions are
 * one-shot, machine-readable, and creds-free. ever-zero-cli double-quote house style (mirrors `agents.ts`).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { readEverYml, writeEverYml } from "../ever-yml.js";
import {
  describePosture,
  engageKillSwitch,
  isKillSwitchEngaged,
  resumeKillSwitch,
} from "../compliance-ops.js";

const ACTIONS = ["show", "kill", "resume"] as const;
type ComplianceAction = (typeof ACTIONS)[number];

export default class Compliance extends EverCommand {
  static override summary = "Show the resolved risk tier + posture, or engage/clear the kill-switch.";
  static override description =
    "The operator face of the always-on native risk-tier governance engine (039). `0 compliance` (bare) " +
    "shows the resolved tier + coordinated posture the kernel decided ONCE at boot. `0 compliance kill " +
    "--reason <r>` engages the critical-tier kill-switch (deny-everything, audited) as a declarative data " +
    "diff on ever.yml — never code (FR-012, Principle 1) — and `0 compliance resume` clears it. All " +
    "actions are one-shot + machine-readable (creds-free).";
  static override examples = [
    "0 compliance",
    "0 compliance show",
    "0 compliance kill --reason 'incident-42'",
    "0 compliance resume",
  ];
  static override args = {
    action: Args.string({
      description: ACTIONS.join(" | ") + " (default: show)",
      required: false,
      options: [...ACTIONS],
    }),
  };
  static override flags = {
    reason: Flags.string({ description: "the attributable reason recorded on a kill engagement" }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Compliance);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const action: ComplianceAction = (args.action as ComplianceAction | undefined) ?? "show";

    if (action === "show") {
      // READ the posture the kernel resolved ONCE at boot (never re-decided here, FR-015).
      const show = describePosture({
        posture: ctx.resolved?.posture,
        killSwitchEngaged: isKillSwitchEngaged(ctx.config),
        // 047 FR-007: surface the boot-time SEC disclosure present/missing findings (empty unless the
        // opt-in SEC framework is selected) so a missing REQUIRED disclosure is reported here.
        disclosures: ctx.secDisclosures,
      });
      return this.ok({ action: "show", ...show });
    }

    if (action === "kill") {
      if (!flags.reason) {
        return this.fail(
          { error: "usage", hint: "0 compliance kill --reason <reason> (an attributable reason is required)" },
          2,
        );
      }
      // Engage the live runtime kill-switch (audited) AND persist the declarative flag as a data diff.
      // We re-read the ON-DISK doc (not the --profile-overlaid effective config) so the persisted diff is
      // exactly the operator's ever.yml, never an overlay value (Principle 1 — a reviewable data diff).
      const onDisk = await readEverYml(ctx.cwd);
      const result = await engageKillSwitch({ config: onDisk, reason: flags.reason });
      await writeEverYml(ctx.cwd, result.config);
      return this.ok({ action: "kill", engaged: result.engaged, reason: flags.reason });
    }

    // resume
    const onDisk = await readEverYml(ctx.cwd);
    const result = await resumeKillSwitch({ config: onDisk });
    await writeEverYml(ctx.cwd, result.config);
    return this.ok({ action: "resume", engaged: result.engaged });
  }
}
