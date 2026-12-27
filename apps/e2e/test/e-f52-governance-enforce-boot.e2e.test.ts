/**
 * E-F52 · WHOLE-PRODUCT e2e: the 039 always-on RISK-TIER governance engine resolved through the REAL
 * kernel boot, then ENFORCED at runtime — a strict posture resolved at boot DENIES a gated action
 * through the live runtime gate (039-risk-tiers; FR-002/FR-004/FR-013/FR-015/FR-019, Acceptance #5/#8/#9,
 * NFR-002/NFR-007).
 *
 * Two layers are individually covered but NEVER joined end-to-end:
 *   - `packages/kernel/test/lifecycle/governance-boot.test.ts` proves `bootFromPlugins` ATTACHES a
 *     `GovernancePosture` to `ResolvedRuntime.posture`, but stops there — it never feeds that posture
 *     into the runtime gate to prove a real DENY.
 *   - `packages/runtime/test/risk-tiers.e2e.test.ts` proves `applyPosture` DENIES under `deny-by-default`,
 *     but builds the posture from `TIER_POSTURE[...]` DIRECTLY — never through a kernel boot.
 *   - `apps/e2e/test/e-f47-...` drives the `0 compliance show` CLI READ side + the kill-switch DATA
 *     diff, and pins the fail-closed-with-no-sink gap as a SILENT default downgrade in `show`.
 * NOTHING drives the WHOLE chain: a plugin contributes a `GovernanceProvider` behind the always-on
 * `GovernanceProviderRef` seam → the REAL kernel resolves the posture ONCE at boot → that exact frozen
 * `ResolvedRuntime.posture` is applied over the runtime gate → a gated action is genuinely DENIED. This
 * suite is that missing leg, plus the live kill-switch over the boot-resolved posture, plus an honest
 * pin of the boot-time fail-closed behavior of the REAL tier→posture mapping.
 *
 * REAL GAP FOUND (asserted honestly, never faked; pinned as-built, NOT "fixed" speculatively):
 *   The kernel layer binds NO `AuditSink` (v1 — kernel.ts `resolveGovernancePosture` never passes
 *   `auditSink`, and there is no kernel-layer seam to provide one). `resolveGovernance` FAILS CLOSED
 *   when a mandated-audit posture (`auditMandated: true`, which the fixed `TIER_POSTURE` mapping sets
 *   for BOTH `high` AND `critical`) has no resolvable sink. That throw PROPAGATES out of
 *   `bootFromPlugins` (it is NOT contained as a degraded plugin) — so a project declaring
 *   `risk_tier: high|critical` with the DEFAULT mapping (or any provider returning the real mapping)
 *   CANNOT boot the kernel at all. Consequence: the STRICT runtime enforcement those tiers describe is
 *   only reachable today by a governance plugin that returns a strict gate disposition with
 *   `auditMandated: false` (decoupling the audit mandate from the gate disposition) — i.e. there is no
 *   creds-free way to boot a fully-mandated `critical` posture through the kernel. We assert the ACTUAL
 *   behavior (the boot throws) and pin it so a future fix (a kernel-layer `AuditSink` seam, e.g. binding
 *   the runtime's `InMemoryAuditSink` default) is a deliberate, reviewed change — and the gap is visible
 *   in CI.
 *
 * CREDS-FREE BY DESIGN: a scripted in-test `GovernanceProvider`, a scripted allow-list gate, the
 * runtime's `InMemoryAuditSink` for the kill-switch trail. No model, no network, no secret. The engine
 * under test (the kernel resolve + the runtime apply/kill-switch) is REAL — only the external seams it
 * consumes (the provider + the wrapped gate) are scripted fakes (Principle 4 / NFR for honest e2e).
 */

import { describe, it, expect, vi } from "vitest";

// The REAL kernel boot + the always-on governance seam token.
import { bootFromPlugins } from "@ever-zero/kernel";
import { definePlugin } from "@ever-zero/plugin";
import { GovernanceProviderRef, TIER_POSTURE } from "@ever-zero/core";
import type { GovernanceProvider, GovernancePosture, RiskTier } from "@ever-zero/core";

// The REAL runtime governance engine that CONSUMES the boot-resolved posture.
import {
  applyPosture,
  createKillSwitch,
  InMemoryAuditSink,
} from "@ever-zero/runtime";
import type { PolicyGate, PrimitiveAccess } from "@ever-zero/runtime";

/** A gate that only allows explicitly-listed tools — every other access denies, attributably. */
function allowListGate(allowed: readonly string[]): PolicyGate {
  return {
    async check(access: PrimitiveAccess) {
      if (access.kind === "tool" && allowed.includes(access.tool)) return { allow: true };
      return { allow: false, reason: "not-listed" };
    },
  };
}

/**
 * Build a governance plugin that contributes `posture` BEHIND the always-on `GovernanceProviderRef`
 * seam (the kernel resolves it ONCE at boot). The provider's resolve is wrapped with a call COUNTER so
 * the test can prove resolution happens exactly once (NFR-007). Returns the plugin + the counter.
 */
function governancePlugin(name: string, posture: GovernancePosture): {
  plugin: ReturnType<typeof definePlugin>;
  calls: () => number;
} {
  let n = 0;
  const provider: GovernanceProvider = {
    resolve(_tier: RiskTier): GovernancePosture {
      n++;
      return posture;
    },
  };
  const plugin = definePlugin({
    name,
    provides: [{ ref: GovernanceProviderRef, impl: () => provider }],
  });
  return { plugin, calls: () => n };
}

/** A strict `deny-by-default` posture WITHOUT a mandated audit, so the kernel can boot it creds-free. */
const STRICT_NO_AUDIT: GovernancePosture = {
  tier: "critical",
  permissionModeDefault: "read-only",
  gateDisposition: "deny-by-default",
  auditMandated: false, // see the REAL GAP header: a mandated-audit posture refuses to boot (no sink).
  toolScopeEnforced: true,
  killSwitchEnabled: true,
};

function bootOpts(compliance?: { risk_tier: RiskTier }) {
  return {
    root: "/virtual-ef52",
    env: { NODE_ENV: "test" },
    selection: { providers: {}, extensions: [], ...(compliance ? { compliance } : {}) },
    mode: "dev",
  } as never;
}

describe("E-F52 · 039 governance resolved through the REAL kernel boot, then enforced at runtime", () => {
  it("default boot (no compliance block) attaches the safe `standard` posture, frozen (FR-002)", async () => {
    const resolved = await bootFromPlugins(bootOpts(), []);
    expect(resolved.posture).toBeDefined();
    expect(resolved.posture).toEqual(TIER_POSTURE.standard);
    expect(Object.isFrozen(resolved.posture)).toBe(true);
    // Under the standard `ask` posture, the wrapped gate decides verbatim — an allowed tool clears,
    // an unlisted one denies (the engine is ALWAYS-ON; even `standard` has a real gate, NFR-001).
    const applied = applyPosture(resolved.posture!, { gate: allowListGate(["docs.read"]) });
    expect((await applied.gate.check({ kind: "tool", tool: "docs.read" })).allow).toBe(true);
    expect((await applied.gate.check({ kind: "tool", tool: "deploy.run" })).allow).toBe(false);
  }, 60_000);

  it("a strict provider resolved at boot DENIES a gated action through the live runtime gate (FR-004/FR-013, Acceptance #5)", async () => {
    const { plugin, calls } = governancePlugin("@e2e/strict-governance", STRICT_NO_AUDIT);
    const resolved = await bootFromPlugins(bootOpts({ risk_tier: "critical" }), [plugin]);

    // The kernel resolved the contributed posture ONCE at boot, clean (no degrade), and FROZE it.
    expect(resolved.degraded).toEqual([]);
    expect(calls()).toBe(1); // resolved exactly once at boot (NFR-007)
    expect(resolved.posture?.gateDisposition).toBe("deny-by-default");
    expect(Object.isFrozen(resolved.posture)).toBe(true);

    // Apply the EXACT boot-resolved posture over the runtime gate (what the runtime boot wires in).
    const applied = applyPosture(resolved.posture!, { gate: allowListGate(["docs.read"]) });

    // ENFORCEMENT: an explicitly-allowed capability still clears under deny-by-default…
    expect((await applied.gate.check({ kind: "tool", tool: "docs.read" })).allow).toBe(true);
    // …but an UNLISTED capability is DENIED and degrades attributably (never a silent crash/bypass).
    const denied = await applied.gate.check({ kind: "tool", tool: "deploy.run" });
    expect(denied.allow).toBe(false);
    expect(denied.reason).toBeTruthy();

    // The boot-resolved posture surfaces the strict flags (least-privilege scope + kill-switch enabled).
    expect(applied.toolScopeEnforced).toBe(true);
    expect(applied.killSwitchEnabled).toBe(true);
    expect(applied.permissionModeDefault).toBe("read-only");

    // The gate decision is NOT re-resolving the posture on the hot path — N requests reuse the boot
    // posture (the provider counter stays at 1).
    for (let i = 0; i < 20; i++) await applied.gate.check({ kind: "tool", tool: "fetch" });
    expect(calls()).toBe(1);
  }, 60_000);

  it("the kill-switch over the boot-resolved posture flips to deny-everything, audited; resume restores (Acceptance #8)", async () => {
    const { plugin } = governancePlugin("@e2e/strict-governance-ks", STRICT_NO_AUDIT);
    const resolved = await bootFromPlugins(bootOpts({ risk_tier: "critical" }), [plugin]);
    expect(resolved.degraded).toEqual([]);

    const sink = new InMemoryAuditSink();
    const applied = applyPosture(resolved.posture!, { gate: allowListGate(["docs.read"]) });
    const now = () => "2026-06-25T00:00:00.000Z";
    const ks = createKillSwitch({ applied, sink, actor: "operator", now });

    // Before: the boot-resolved disposition is live — an explicitly-allowed tool clears.
    expect(ks.isEngaged()).toBe(false);
    expect((await ks.activeGate().check({ kind: "tool", tool: "docs.read" })).allow).toBe(true);

    // Engage: the SAME live accessor now denies EVERYTHING — even the previously-allowed tool — with
    // no redeploy / no code change (a runtime flip over the boot-resolved posture).
    await ks.engage("incident-9001: suspected prompt injection");
    expect(ks.isEngaged()).toBe(true);
    expect((await ks.activeGate().check({ kind: "tool", tool: "docs.read" })).allow).toBe(false);

    // Resume: the boot-resolved disposition is restored (the allowed tool clears again).
    await ks.resume();
    expect(ks.isEngaged()).toBe(false);
    expect((await ks.activeGate().check({ kind: "tool", tool: "docs.read" })).allow).toBe(true);

    // Both engage + resume were recorded as attributable kill-switch governance events.
    const ksEvents = sink.events.filter((e) => e.capability.kind === "kill-switch");
    expect(ksEvents.length).toBe(2);
    expect(ksEvents.every((e) => e.actor === "operator" && e.at === now())).toBe(true);
  }, 60_000);

  it(
    "REAL GAP: the DEFAULT mapping at `critical` mandates audit; with no kernel-layer AuditSink the boot FAILS CLOSED (throws)",
    async () => {
      // No governance plugin ⇒ the always-on DEFAULT provider (the fixed `TIER_POSTURE` mapping). At
      // `critical` that posture has `auditMandated: true`; the kernel binds no `AuditSink`, so
      // `resolveGovernance` fails closed and the throw PROPAGATES out of `bootFromPlugins` (NOT a
      // contained degrade). We assert the boot REJECTS — pinning the as-built fail-closed behavior.
      await expect(bootFromPlugins(bootOpts({ risk_tier: "critical" }), [])).rejects.toThrow(
        /mandates an audit trail but no AuditSink is resolvable/,
      );
    },
    60_000,
  );

  it(
    "REAL GAP: even a provider returning the REAL `critical` mapping (auditMandated:true) cannot boot — the fail-closed check sees the contributed posture",
    async () => {
      // A plugin that returns the fixed mapping verbatim (auditMandated:true at critical) is subject to
      // the SAME fail-closed check (the check runs on the RESOLVED posture, after the provider). So
      // there is no creds-free way to boot a fully-mandated critical posture through the kernel today —
      // strict enforcement is only reachable via a posture with `auditMandated:false` (the test above).
      const { plugin } = governancePlugin("@e2e/real-mapping-governance", TIER_POSTURE.critical);
      await expect(bootFromPlugins(bootOpts({ risk_tier: "critical" }), [plugin])).rejects.toThrow(
        /mandates an audit trail but no AuditSink is resolvable/,
      );

      // And `high` (also auditMandated:true in the fixed mapping) likewise refuses to boot with no sink.
      await expect(bootFromPlugins(bootOpts({ risk_tier: "high" }), [])).rejects.toThrow(
        /mandates an audit trail but no AuditSink is resolvable/,
      );
    },
    60_000,
  );

  it("an invalid `risk_tier` is rejected at Selection construction, before any posture resolves (FR-016)", () => {
    // `Selection` validates the tier at construction (inside `createKernel`, BEFORE the async boot
    // promise) — so this throws SYNCHRONOUSLY, not as a rejected promise (cf. the kernel boot test).
    expect(() => bootFromPlugins(bootOpts({ risk_tier: "extreme" as never }), [])).toThrow(/risk_tier/);
  });
});
