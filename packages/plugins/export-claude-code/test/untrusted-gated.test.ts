/**
 * @ever-zero/export-claude-code — T016 untrusted-gated.test.ts (TDD: written to FAIL first).
 *
 * Role: EVERY artifact rides out born-`Untrusted` and is cleared ONLY by 037's policy gate, after the
 * eval-gate — with NO template exemption. The deterministic 1:1 templates and the verbatim skill copy
 * are NOT trusted shortcuts: they clear the IDENTICAL two gates as the AI path. A denied policy gate
 * blocks the artifact (it is never silently trusted). The adapter owns no gate (NFR-004 / Principle 6).
 *
 * FR/CON: NFR-004 (delegation), Principle 6 (born Untrusted; cleared only by the policy gate),
 *   FR-002, acceptance #6 (no template exemption from the gate).
 */

import { describe, expect, it } from "vitest";
import { claudeCodeAdapter } from "../src/index.js";
import {
  fixtureContext,
  scriptedEngineHarness,
  scriptedPolicyGate,
} from "./fixtures/fakes.js";

describe("export-claude-code — every artifact is born Untrusted, cleared only by the policy gate", () => {
  it("the eval-gate then policy-gate clear EVERY artifact (deterministic + copy, no template exemption)", async () => {
    const gate = scriptedPolicyGate();
    const engine = scriptedEngineHarness(gate);
    const manifest = claudeCodeAdapter.declareManifest(fixtureContext());
    const out = await engine.run(manifest.artifacts, { target: "claude-code", seed: 3, commit: false });

    // The gate saw EVERY artifact (deterministic prompt/instructions AND the verbatim skill copy).
    expect(gate.seen.length).toBe(manifest.artifacts.length);
    // The eval-gate runs before the policy-gate for every artifact (no shortcut).
    const firstEval = engine.log.steps.indexOf("eval-gate");
    const firstPolicy = engine.log.steps.indexOf("policy-gate");
    expect(firstEval).toBeGreaterThanOrEqual(0);
    expect(firstPolicy).toBeGreaterThan(firstEval);
    // Each artifact's provenance is Trusted ONLY because policy passed (born Untrusted otherwise).
    for (const art of out) {
      expect(art.provenance.status).toBe("Trusted");
    }
  });

  it("a denied policy gate blocks the artifact (it is never silently trusted)", async () => {
    const gate = scriptedPolicyGate({ deny: true });
    const engine = scriptedEngineHarness(gate);
    const manifest = claudeCodeAdapter.declareManifest(fixtureContext());
    await expect(
      engine.run(manifest.artifacts, { target: "claude-code", seed: 3, commit: false }),
    ).rejects.toThrow(/DENIED/);
  });

  it("the adapter owns no gate/cache/commit member (the engine clears the brand, not the adapter)", () => {
    const bag = claudeCodeAdapter as unknown as Record<string, unknown>;
    expect(bag.materialize).toBeUndefined();
    expect(bag.cacheKey).toBeUndefined();
    expect(bag.commit).toBeUndefined();
    expect(bag.policyGate).toBeUndefined();
  });
});
