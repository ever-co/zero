/**
 * @ever-zero/export-copilot — T030 untrusted-gated.test.ts (TDD: written to FAIL first).
 *
 * Role: EVERY artifact — the deterministic 1:1 prose templates included — rides out born-`Untrusted`
 * and is cleared ONLY by 037's policy gate, after the eval-gate, with NO exemption. The deterministic
 * path is NOT a trusted shortcut: it clears the IDENTICAL two gates. A denied policy gate blocks the
 * artifact (never silently trusted). The adapter owns no gate (NFR-004 / Principle 6).
 *
 * FR/CON: FR-008/FR-013 (born Untrusted; cleared only by the policy gate), NFR-004 (delegation),
 *   acceptance #6 (no template exemption from the gate).
 */

import { describe, expect, it } from "vitest";
import { copilotAdapter } from "../src/index.js";
import { fixtureContext, scriptedEngineHarness, scriptedPolicyGate } from "./fixtures/fakes.js";

describe("export-copilot — deterministic artifacts ride out Untrusted, cleared only by the gate", () => {
  it("the eval-gate then policy-gate clear EVERY artifact (no exemption)", async () => {
    const gate = scriptedPolicyGate();
    const engine = scriptedEngineHarness(gate);
    const manifest = copilotAdapter.declareManifest(fixtureContext());
    const out = await engine.run(manifest.artifacts, { target: "copilot", seed: 3, commit: false });

    // The gate saw EVERY artifact (no shortcut for the deterministic path).
    expect(gate.seen.length).toBe(manifest.artifacts.length);
    const firstEval = engine.log.steps.indexOf("eval-gate");
    const firstPolicy = engine.log.steps.indexOf("policy-gate");
    expect(firstEval).toBeGreaterThanOrEqual(0);
    expect(firstPolicy).toBeGreaterThan(firstEval);
    for (const art of out) {
      expect(art.provenance.status).toBe("Trusted");
    }
  });

  it("a denied policy gate blocks the artifact (never silently trusted)", async () => {
    const gate = scriptedPolicyGate({ deny: true });
    const engine = scriptedEngineHarness(gate);
    const manifest = copilotAdapter.declareManifest(fixtureContext());
    await expect(
      engine.run(manifest.artifacts, { target: "copilot", seed: 3, commit: false }),
    ).rejects.toThrow(/DENIED/);
  });

  it("the adapter owns no gate/cache/commit member (the engine clears the brand, not the adapter)", () => {
    const bag = copilotAdapter as unknown as Record<string, unknown>;
    expect(bag.materialize).toBeUndefined();
    expect(bag.cacheKey).toBeUndefined();
    expect(bag.commit).toBeUndefined();
    expect(bag.policyGate).toBeUndefined();
    expect(bag.generate).toBeUndefined();
  });
});
