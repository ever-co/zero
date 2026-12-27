/**
 * `0 compliance` verb (039-risk-tiers; T022 / T041 / T045). FR-012, FR-015, Principle 1.
 *
 * `0 compliance` is the operator face of the always-on native risk-tier governance ENGINE: it READS
 * the posture the kernel resolved ONCE at boot (it never re-implements the engine) and engages/clears
 * the critical-tier kill-switch as a DECLARATIVE data diff (ever.yml `compliance.kill_switch.engaged`)
 * — never code (Principle 1). These tests drive the testable ops module (`compliance-ops.ts`) the
 * oclif command delegates to (mirroring `status-ops.ts`), the new `compliance` VerbSpec, and the
 * host-side `compliance:` schema/ever.yml plumbing — all creds-free / offline-deterministic.
 *
 * TDD: written to FAIL before the impl lands (the ops module + the VerbSpec + the schema slice do not
 * exist yet). Native-generic phrasing (no product/regulator names); a framework stand-in, where used,
 * is the neutral `@example/framework-x`.
 */

import { describe, expect, it } from "vitest";
import { TIER_POSTURE, type GovernanceEvent, type GovernancePosture } from "@ever-zero/core/governance";
import {
  describePosture,
  engageKillSwitch,
  resumeKillSwitch,
  isKillSwitchEngaged,
  type ComplianceShowResult,
} from "../../src/compliance-ops.js";
import { COMMAND_SURFACE, findVerb } from "../../src/command-surface.js";
import { validateEverYml } from "../../src/ever-yml-schema.js";
import type { EverYml } from "../../src/ever-yml.js";

describe("describePosture — `0 compliance` shows the resolved tier + posture (FR-015)", () => {
  it("reports the resolved posture verbatim from the boot result (never re-decided)", () => {
    const posture: GovernancePosture = TIER_POSTURE.high;
    const out: ComplianceShowResult = describePosture({ posture, killSwitchEngaged: false });
    expect(out.tier).toBe("high");
    expect(out.posture.gateDisposition).toBe("ask");
    expect(out.posture.auditMandated).toBe(true);
    expect(out.posture.toolScopeEnforced).toBe(true);
    expect(out.posture.killSwitchEnabled).toBe(false);
    expect(out.killSwitchEngaged).toBe(false);
    expect(out.source).toBe("boot");
  });

  it("falls back to the DEFAULT tier `standard` posture when the kernel bound no posture (FR-002)", () => {
    // No `compliance:` block and/or a boot that attached no posture ⇒ the engine is still active at the
    // safe default `standard` (the engine is always-on; absence is never `no governance`).
    const out = describePosture({ posture: undefined, killSwitchEngaged: false });
    expect(out.tier).toBe("standard");
    expect(out.posture.gateDisposition).toBe("ask");
    expect(out.posture.killSwitchEnabled).toBe(false);
    expect(out.source).toBe("default");
  });

  it("surfaces the engaged kill-switch state read from the declarative config", () => {
    const out = describePosture({ posture: TIER_POSTURE.critical, killSwitchEngaged: true });
    expect(out.tier).toBe("critical");
    expect(out.posture.gateDisposition).toBe("deny-by-default");
    expect(out.posture.killSwitchEnabled).toBe(true);
    expect(out.killSwitchEngaged).toBe(true);
  });
});

describe("engageKillSwitch / resumeKillSwitch — declarative toggle as a data diff (FR-012, P1)", () => {
  it("engage writes `compliance.kill_switch.engaged: true` WITHOUT touching code", async () => {
    const before: EverYml = { compliance: { risk_tier: "critical" } };
    const events: GovernanceEvent[] = [];
    const result = await engageKillSwitch({
      config: before,
      reason: "incident-42",
      sink: { write: async (e) => void events.push(e) },
    });
    // The input is never mutated (a reviewable data read, Principle 1).
    expect((before as { compliance?: { kill_switch?: unknown } }).compliance?.kill_switch).toBeUndefined();
    // The new doc carries the engaged flag — a data diff, not a code change.
    expect(result.config.compliance?.kill_switch?.engaged).toBe(true);
    expect(result.config.compliance?.risk_tier).toBe("critical");
    expect(result.engaged).toBe(true);
  });

  it("engage emits an attributable kill-switch GovernanceEvent (audited, FR-012)", async () => {
    const events: GovernanceEvent[] = [];
    await engageKillSwitch({
      config: { compliance: { risk_tier: "critical" } },
      reason: "incident-42",
      sink: { write: async (e) => void events.push(e) },
    });
    expect(events).toHaveLength(1);
    const ev = events[0]!;
    expect(ev.capability).toEqual({ kind: "kill-switch", action: "engage" });
    expect(ev.reason).toContain("incident-42");
    expect(typeof ev.at).toBe("string");
  });

  it("resume clears the flag (engaged:false) and audits the resume", async () => {
    const before: EverYml = { compliance: { risk_tier: "critical", kill_switch: { engaged: true } } };
    const events: GovernanceEvent[] = [];
    const result = await resumeKillSwitch({
      config: before,
      sink: { write: async (e) => void events.push(e) },
    });
    expect(result.config.compliance?.kill_switch?.engaged).toBe(false);
    expect(result.engaged).toBe(false);
    expect(events).toHaveLength(1);
    expect(events[0]!.capability).toEqual({ kind: "kill-switch", action: "resume" });
  });

  it("the engaged flag round-trips through the runtime kill-switch end-to-end (no redeploy, T045)", async () => {
    // engage ⇒ the runtime kill-switch flips the ACTIVE gate to deny-everything; resume restores it.
    const engaged = await engageKillSwitch({
      config: { compliance: { risk_tier: "critical" } },
      reason: "incident-42",
    });
    expect(isKillSwitchEngaged(engaged.config)).toBe(true);
    const decisionEngaged = await engaged.runtime.activeGate().check({ kind: "tool", tool: "deploy" });
    expect(decisionEngaged.allow).toBe(false);

    const resumed = await resumeKillSwitch({ config: engaged.config });
    expect(isKillSwitchEngaged(resumed.config)).toBe(false);
    const decisionResumed = await resumed.runtime.activeGate().check({ kind: "tool", tool: "deploy" });
    // The critical tier is deny-by-default for an unlisted access, but the gate EXISTS and degrades
    // (never the deny-EVERYTHING of the engaged switch by reason). The point: resume left the kill-switch
    // disengaged, so the runtime control reports not-engaged.
    expect(resumed.runtime.isEngaged()).toBe(false);
    void decisionResumed;
  });
});

describe("`compliance` VerbSpec (T004) — diagnostics catalog entry only", () => {
  it("is registered in the command surface with the kill/resume action arg", () => {
    const spec = findVerb("compliance");
    expect(spec).toBeDefined();
    expect(spec!.register).toBe("verb");
    expect(spec!.args.some((a) => a.name === "action")).toBe(true);
    expect(spec!.fr).toContain("FR-012");
  });

  it("does not regress the rest of the surface (additive)", () => {
    expect(COMMAND_SURFACE.filter((v) => v.name === "compliance")).toHaveLength(1);
    // The established verbs are still present.
    expect(findVerb("agents")).toBeDefined();
    expect(findVerb("status")).toBeDefined();
  });
});

describe("host-side `compliance:` ever.yml validation (FR-016) — invalid risk_tier rejected", () => {
  it("accepts a valid tier + kill_switch block", () => {
    const errors = validateEverYml({ compliance: { risk_tier: "high", kill_switch: { engaged: false } } });
    expect(errors).toEqual([]);
  });

  it("accepts an absent compliance block (additive — pre-039 configs unchanged)", () => {
    expect(validateEverYml({ plugins: ["@ever-zero/plugin-ui"] })).toEqual([]);
  });

  it("rejects an unknown risk_tier — never defaulted or admitted (FR-016)", () => {
    const errors = validateEverYml({ compliance: { risk_tier: "extreme" } });
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join(" ")).toMatch(/risk_tier/);
  });

  it("treats `frameworks` as an opaque pass-through reserved for 047 (not interpreted here)", () => {
    const errors = validateEverYml({
      compliance: { risk_tier: "high", frameworks: ["@example/framework-x"] },
    });
    expect(errors).toEqual([]);
  });
});
