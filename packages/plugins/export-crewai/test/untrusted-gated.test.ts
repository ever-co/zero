/**
 * @ever-zero/export-crewai — T024 untrusted-gated.test.ts (TDD: written to FAIL first).
 *
 * Role: EVERY artifact — the deterministic 1:1 Python templates AND the AI-path tool bodies — rides out
 * born-`Untrusted` and is cleared ONLY by 037's policy gate, after the eval-gate, with NO exemption.
 * The deterministic path is NOT a trusted shortcut: it clears the IDENTICAL two gates as the AI path.
 * A denied policy gate blocks the artifact (never silently trusted). The adapter owns no gate (NFR-004
 * / Principle 6).
 *
 * FR/CON: FR-008/FR-013 (born Untrusted; cleared only by the policy gate), NFR-004 (delegation),
 *   acceptance #6 (no template exemption from the gate).
 */

import { describe, expect, it } from "vitest";
import { crewaiAdapter } from "../src/index.js";
import {
  fixtureContext,
  scriptedEngineHarness,
  scriptedPolicyGate,
} from "./fixtures/fakes.js";

describe("export-crewai — deterministic AND AI artifacts ride out Untrusted, cleared only by the gate", () => {
  it("the eval-gate then policy-gate clear EVERY artifact (deterministic + ai, no exemption)", async () => {
    const gate = scriptedPolicyGate();
    const engine = scriptedEngineHarness(gate);
    const manifest = crewaiAdapter.declareManifest(fixtureContext());
    const out = await engine.run(manifest.artifacts, { target: "crewai", seed: 3, commit: false });

    // The fixture exercises BOTH paths (a deterministic agent scaffold + an AI tool body).
    const strategies = new Set(engine.log.strategies.map((s) => s.strategy));
    expect(strategies.has("deterministic")).toBe(true);
    expect(strategies.has("ai")).toBe(true);

    // The gate saw EVERY artifact (deterministic AND AI — no shortcut).
    expect(gate.seen.length).toBe(manifest.artifacts.length);
    // The eval-gate runs before the policy-gate for every artifact.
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
    const manifest = crewaiAdapter.declareManifest(fixtureContext());
    await expect(
      engine.run(manifest.artifacts, { target: "crewai", seed: 3, commit: false }),
    ).rejects.toThrow(/DENIED/);
  });

  it("the adapter owns no gate/cache/commit member (the engine clears the brand, not the adapter)", () => {
    const bag = crewaiAdapter as unknown as Record<string, unknown>;
    expect(bag.materialize).toBeUndefined();
    expect(bag.cacheKey).toBeUndefined();
    expect(bag.commit).toBeUndefined();
    expect(bag.policyGate).toBeUndefined();
  });
});
