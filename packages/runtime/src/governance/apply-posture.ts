/**
 * @ever-zero/runtime · governance/apply-posture.ts — apply a resolved GovernancePosture over the EXISTING
 * fail-closed primitive-access gate (039-risk-tiers; native, generic phrasing — NO product/regulator
 * names). FR-004/005/006/013, FR-019, NFR-001/002.
 *
 * Given the posture the kernel resolved ONCE at boot (`@ever-zero/core` GovernancePosture / TIER_POSTURE),
 * this SELECTS the disposition the EXISTING runtime gate runs in — it NEVER forks `agentic/gate.ts`:
 *   - `allow-by-default` (low)  — an unlisted access CLEARS (relaxes the DEFAULT, not the gate);
 *   - `ask` (standard/high)     — defer to the wrapped gate's decision verbatim;
 *   - `deny-by-default` (critical) — only an explicitly-allowed access clears; an unlisted access is
 *     DENIED and the caller DEGRADES (proceeds without the capability), never crashes.
 * Under EVERY disposition the wrapped gate is run through `clearGate`, so a gate that THROWS is a DENY
 * (fail-closed, NFR-002) — `allow-by-default` never masks a throwing gate as an allow. There is no
 * posture that removes the gate's existence (the absolute floor, NFR-001) — even `low` and an absent
 * wrapped gate yield a real `PolicyGate`.
 *
 * The runtime carries the IO (the gate wiring); `@ever-zero/core` stays IO-free. @ever-zero/runtime double-quote
 * house style. Additive — the existing `clearGate`/`denyAllGate` and the agentic contracts are
 * untouched.
 */

import type {
  GateDisposition,
  GovernancePosture,
  PermissionModeDefault,
  RiskTier,
} from "@ever-zero/core/governance";
import type { GateDecision, PolicyGate, PrimitiveAccess } from "../agentic/contracts.js";
import { clearGate } from "../agentic/gate.js";

/** Inputs to {@link applyPosture}: the EXISTING wrapped gate (016/027) and optional clock. */
export interface ApplyPostureOptions {
  /** The wrapped fail-closed gate (016-policy-gate). Absent ⇒ an allow-all baseline (dev default). */
  gate?: PolicyGate;
}

/**
 * The posture applied over the live controls — the value the runtime boot wires into the request
 * path. The `gate` here is the EXISTING gate wrapped with the selected disposition (never a new gate).
 */
export interface AppliedPosture {
  readonly tier: RiskTier;
  readonly gateDisposition: GateDisposition;
  readonly permissionModeDefault: PermissionModeDefault;
  readonly toolScopeEnforced: boolean;
  readonly auditMandated: boolean;
  readonly killSwitchEnabled: boolean;
  /** The EXISTING gate wrapped with the selected disposition; always a real gate (NFR-001). */
  readonly gate: PolicyGate;
}

/**
 * Build a disposition-aware gate around the wrapped gate. The wrapped gate is ALWAYS consulted via
 * `clearGate` (so a throw ⇒ DENY, fail-closed). The disposition only changes what happens when the
 * wrapped gate does NOT explicitly allow:
 *   - allow-by-default: a non-explicit-allow becomes an ALLOW (unless the gate threw — that stays DENY);
 *   - ask:             the wrapped decision passes through verbatim;
 *   - deny-by-default: a non-explicit-allow becomes a DENY (degrade), with an attributable reason.
 */
function dispositionGate(disposition: GateDisposition, wrapped: PolicyGate | undefined): PolicyGate {
  return {
    async check(access: PrimitiveAccess): Promise<GateDecision> {
      const decision = await clearGate(wrapped, access);
      // A gate that threw is reported by clearGate as a denial whose reason starts with
      // "gate-error" — that DENY is authoritative under every disposition (fail-closed, NFR-002).
      const isGateError =
        !decision.allow && typeof decision.reason === "string" && decision.reason.startsWith("gate-error");
      if (decision.allow || isGateError) return decision;

      switch (disposition) {
        case "allow-by-default":
          // Relax the DEFAULT: an unlisted (non-allowed, non-erroring) access clears.
          return { allow: true };
        case "ask":
          return decision;
        case "deny-by-default":
          // Only explicitly-allowed access clears; an unlisted access DEGRADES (attributable).
          return { allow: false, reason: decision.reason ?? "deny-by-default: access not explicitly allowed" };
        default: {
          // Exhaustiveness guard — an unknown disposition fails closed (NFR-002).
          const _never: never = disposition;
          return { allow: false, reason: `unknown-disposition: ${String(_never)}` };
        }
      }
    },
  };
}

/**
 * Apply a resolved posture over the EXISTING gate. Pure + synchronous (the gate it returns is async).
 * Never removes the gate's existence — even `low` with no wrapped gate yields a real gate (NFR-001).
 */
export function applyPosture(posture: GovernancePosture, options: ApplyPostureOptions = {}): AppliedPosture {
  return {
    tier: posture.tier,
    gateDisposition: posture.gateDisposition,
    permissionModeDefault: posture.permissionModeDefault,
    toolScopeEnforced: posture.toolScopeEnforced,
    auditMandated: posture.auditMandated,
    killSwitchEnabled: posture.killSwitchEnabled,
    gate: dispositionGate(posture.gateDisposition, options.gate),
  };
}
