/**
 * @ever-zero/plugin-opengap — U1 scaffold contract (045-opengap-recognition, T001-T006).
 *
 * Offline-deterministic; no model/network/secrets. This unit only SCAFFOLDS the package, so the
 * tests assert the SCAFFOLD contract, not behavior:
 *   1. the plugin identity (definePlugin name) + least-privilege needs (P9, CON-001);
 *   2. the vendored contract divergences (RiskTier reconciled to @ever-zero/core; in-plugin OpenGapConvention id);
 *   3. every behavioral surface is a STUB that throws "not implemented" (TDD — behavior lands later);
 *   4. the public-export surface downstream units import is present.
 */

import { describe, expect, it } from "vitest";
import { TIER_POSTURE } from "@ever-zero/core";

import plugin, {
  openGapPlugin,
  OPENGAP_NEEDS,
  openGapPluginCapability,
  isOpenGapRepo,
  convention,
  recognize,
  readManifest,
  bridgeSelection,
  toRiskTier,
  mapComplianceTier,
  deterministicTarget,
  supportRecord,
  recognizeInstructions,
  recognizeSkills,
  recognizeMemory,
  recognizeKnowledge,
  recognizeTools,
  recognizeAgents,
  recognizeHooks,
  recognizeWorkflows,
} from "./index.js";

describe("U1 — plugin identity + least-privilege needs (FR-001, P9, CON-001)", () => {
  it("the default export IS the named openGapPlugin (definePlugin identity)", () => {
    expect(plugin).toBe(openGapPlugin);
    expect(openGapPlugin.name).toBe("@ever-zero/plugin-opengap");
  });

  it("declares the least-privilege native-path needs (FS read only; no network, no secrets)", () => {
    expect(OPENGAP_NEEDS).toBe(openGapPluginCapability);
    expect(OPENGAP_NEEDS.filesystem.read).toEqual(["<root>/**"]);
    expect(OPENGAP_NEEDS.filesystem.write).toEqual([]);
    expect(OPENGAP_NEEDS.network).toEqual([]);
    expect(OPENGAP_NEEDS.secrets).toEqual([]);
  });
});

describe("U2 — the behavioral surface is now IMPLEMENTED (no longer a 'not implemented' stub)", () => {
  // U1 asserted these were stubs; U2 (this unit) replaces the stubs with real implementations. This
  // block is the additive successor: it proves the SAME surface is now callable and pure/deterministic
  // where applicable, without re-introducing the throwing stubs. Behavior depth is covered by the
  // dedicated test/*.test.ts suites; here we only assert "the stub is gone".
  it("the pure/sync surface no longer throws 'not implemented'", () => {
    expect(() => convention()).not.toThrow();
    expect(() => toRiskTier("high")).not.toThrow();
    expect(toRiskTier("medium")).toBe("standard");
    expect(() =>
      mapComplianceTier({ risk_tier: "high" }, (tier) => TIER_POSTURE[tier]),
    ).not.toThrow();
    expect(() => deterministicTarget()).not.toThrow();
    expect(() => supportRecord()).not.toThrow();
    expect(() => bridgeSelection({ name: "a", version: "1", description: "d" })).not.toThrow();
  });

  it("the async recognizer surface returns a Promise (no synchronous stub throw)", async () => {
    await expect(isOpenGapRepo("/no/such/root")).resolves.toBe(false);
    await expect(recognize("/no/such/root")).resolves.toMatchObject({ convention: "opengap" });
    await expect(readManifest("/no/such/root")).resolves.toBeUndefined();
  });

  it("every per-concept recognizer is now an async function returning undefined for an empty root", async () => {
    for (const fn of [
      recognizeInstructions,
      recognizeSkills,
      recognizeMemory,
      recognizeKnowledge,
      recognizeTools,
      recognizeAgents,
      recognizeHooks,
      recognizeWorkflows,
    ]) {
      await expect(fn("/no/such/root")).resolves.toBeUndefined();
    }
  });
});
