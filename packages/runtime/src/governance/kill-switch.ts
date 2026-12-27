/**
 * @ever-zero/runtime · governance/kill-switch.ts — the critical-tier kill-switch over the EXISTING gate
 * (039-risk-tiers; native, generic phrasing). Acceptance #7, FR-012.
 *
 * Engaging the kill-switch flips the ACTIVE gate to deny-everything for the env (the existing
 * `denyAllGate` shape) so NO new access clears, WITHOUT a code change/redeploy; `resume` restores the
 * tier's disposition (the gate the resolved posture applied). The flip is read through a LIVE accessor
 * (`activeGate()`), so a long-lived request path that closes over the accessor sees the change
 * immediately — no redeploy. Engagement is itself a `GovernanceEvent` (audited).
 *
 * Reuses the EXISTING `denyAllGate` from `agentic/gate.ts` and the `AppliedPosture.gate` from
 * `apply-posture.ts` — there is no second gate. @ever-zero/runtime double-quote house style. Additive.
 */

import type { AuditSink, GovernanceEvent } from "@ever-zero/core/governance";
import type { PolicyGate } from "../agentic/contracts.js";
import { denyAllGate } from "../agentic/gate.js";
import type { AppliedPosture } from "./apply-posture.js";
import type { Clock } from "./audit.js";

/** Construction options for {@link createKillSwitch}. */
export interface KillSwitchOptions {
  /** The applied posture whose gate is the restore target on `resume`. */
  applied: AppliedPosture;
  /** Where the engage/resume `GovernanceEvent` is written (the in-memory default sink in dev/test). */
  sink?: AuditSink;
  /** The acting principal recorded on the engagement event (defaults to `"operator"`). */
  actor?: string;
  /** ISO-timestamp clock (defaults to `() => new Date().toISOString()`). */
  now?: Clock;
}

/**
 * The runtime kill-switch control. `engage` flips the active gate to deny-everything (audited);
 * `resume` restores the tier disposition; `activeGate()` returns the CURRENTLY-active gate (live, so
 * a closed-over caller sees the flip with no redeploy).
 */
export interface RuntimeKillSwitch {
  engage(reason: string): Promise<void>;
  resume(): Promise<void>;
  isEngaged(): boolean;
  /** The currently-active gate — the deny-all gate while engaged, else the tier's applied gate. */
  activeGate(): PolicyGate;
}

/** Build the kill-switch over an applied posture. Starts DISENGAGED (the tier disposition is live). */
export function createKillSwitch(options: KillSwitchOptions): RuntimeKillSwitch {
  const { applied, sink } = options;
  const actor = options.actor ?? "operator";
  const now: Clock = options.now ?? (() => new Date().toISOString());

  let engaged = false;
  const tierGate = applied.gate;

  async function audit(action: "engage" | "resume", reason: string): Promise<void> {
    if (!sink) return;
    const event: GovernanceEvent = {
      actor,
      capability: { kind: "kill-switch", action },
      decision: "deny",
      reason,
      at: now(),
    };
    await sink.write(event);
  }

  return {
    async engage(reason: string): Promise<void> {
      engaged = true;
      await audit("engage", `kill-switch engaged: ${reason}`);
    },
    async resume(): Promise<void> {
      engaged = false;
      await audit("resume", "kill-switch resumed: tier disposition restored");
    },
    isEngaged(): boolean {
      return engaged;
    },
    activeGate(): PolicyGate {
      return engaged ? denyAllGate("kill-switch engaged") : tierGate;
    },
  };
}
