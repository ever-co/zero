/**
 * @ever-zero/plugin-opengap — T020 compliance tier mapping (045, FR-012).
 *
 * Offline-deterministic. Against `compliance-high/`, the OpenGap `compliance/` declared tier maps
 * onto the native `RiskTier`/governance posture (feature 039), the `medium` variant normalizes to
 * `standard`, and NO regulator framework is shipped by this plugin. 039 has LANDED, so the scripted
 * fake posture-selector now SELECTS over the REAL `TIER_POSTURE` table from `@ever-zero/core` (the plugin
 * never defines a posture itself). `toRiskTier` is a REAL pure normalizer tested
 * directly. The exact 1:1 map is a skipped TODO pending final coordination with 039.
 */

import { describe, expect, it, vi } from "vitest";
import { TIER_POSTURE } from "@ever-zero/core";

import { toRiskTier, mapComplianceTier } from "../src/index.js";
import type { GovernancePosture, RiskTier, SelectPosture } from "../src/index.js";

/** A scripted fake 039 posture-selector — deterministic; SELECTS the REAL 039 posture table. */
const fakeSelectPosture: SelectPosture = (tier: RiskTier): GovernancePosture => TIER_POSTURE[tier];

describe("T020 — risk_tier normalization + posture mapping (FR-012)", () => {
  it("toRiskTier passes through low/standard/high/critical and normalizes medium -> standard", () => {
    expect(toRiskTier("low")).toBe("low");
    expect(toRiskTier("standard")).toBe("standard");
    expect(toRiskTier("high")).toBe("high");
    expect(toRiskTier("critical")).toBe("critical");
    expect(toRiskTier("medium")).toBe("standard"); // paper variant -> Ever Zero ladder
    expect(toRiskTier(undefined)).toBe("standard"); // sane default
  });

  it("maps a recognized compliance block onto the 039 posture via the injected selector", () => {
    const spy = vi.fn(fakeSelectPosture);
    const posture = mapComplianceTier(
      { risk_tier: "high", frameworks: ["sec", "finra"], enforcement: "strict" },
      spy,
    );
    expect(spy).toHaveBeenCalledWith("high");
    expect(posture.tier).toBe("high");
    // The high tier is stricter than standard on the real posture axes (audit + tool-scope enforced,
    // gate set to `ask`) — the real-shape equivalent of the old placeholder `enforcement: "strict"`.
    expect(posture.auditMandated).toBe(true);
    expect(posture.toolScopeEnforced).toBe(true);
    expect(posture.gateDisposition).toBe("ask");
  });

  it("normalizes the medium variant before selecting a posture", () => {
    const spy = vi.fn(fakeSelectPosture);
    const posture = mapComplianceTier({ risk_tier: "medium" }, spy);
    expect(spy).toHaveBeenCalledWith("standard");
    expect(posture.tier).toBe("standard");
  });

  it("ships NO regulator framework — the plugin only honors SEC as a built-in, maps a tier", () => {
    // The posture comes WHOLESALE from the 039 engine's table; the plugin invents NO axis itself —
    // even when the manifest names an unhonored regulator (`finra`), the returned posture is exactly
    // the engine's `high` posture (the plugin defines no tier/posture/framework).
    const posture = mapComplianceTier({ risk_tier: "high", frameworks: ["finra"] }, fakeSelectPosture);
    expect(posture).toEqual(TIER_POSTURE.high); // from the engine, not invented by the plugin
  });

  // [NEEDS CLARIFICATION] (T020): the exact tier-by-tier 1:1 map + the enforcement floor coordination
  // with 039 (tighten-only). Pending the 039 engine.
  it.todo("the 1:1 tier map + tighten-only floor are finalized with 039 (pending)");
});
