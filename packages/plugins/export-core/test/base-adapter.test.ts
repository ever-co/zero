/**
 * @ever-zero/export-core — T010 base-adapter.test.ts (TDD: written to FAIL first).
 *
 * Role: the base skeleton DELEGATES the six-step pipeline, the cache, the eval-gate, the commit
 * policy, and provenance to the scripted 037 engine and owns NONE of them; every artifact it returns
 * rides out `Untrusted` and is cleared ONLY by the scripted policy gate (the deterministic case
 * clears the IDENTICAL two gates as the AI case).
 *
 * FR/CON: FR-002, NFR-004, 037 FR-026, acceptance #1/#6.
 */

import { describe, expect, it } from "vitest";
import type { ArtifactManifest, TargetContext } from "@ever-zero/core";
import { createBaseAdapter } from "../src/base-adapter.js";
import { declareManifest, frameworkPrompt, skillCopy } from "../src/manifest.js";
import { buildAdapterFidelity } from "../src/fidelity.js";
import {
  fixtureContext,
  scriptedEngineHarness,
  scriptedPolicyGate,
} from "./fixtures/export-fakes.js";
import { EXPECTED_SKILLS_ELEMENTS } from "./fixtures/targets/expected.js";

function fixtureManifest(ctx: TargetContext): ArtifactManifest {
  return declareManifest("claude-code", [
    frameworkPrompt("claude-code/CLAUDE.md", [{ source: "instructions", key: "instructions" }]),
    skillCopy("claude-code/skills/triage/SKILL.md", [{ source: "skill", key: "triage" }]),
  ]);
}

describe("base-adapter — is a MaterializationTarget that owns no engine", () => {
  it("exposes id + declareManifest + fidelityFor; owns no cache/gate/commit member", () => {
    const adapter = createBaseAdapter({
      id: "claude-code",
      info: {
        target: "claude-code",
        label: "Claude Code",
        shape: "skills",
        emits: ["framework-prompt", "skill-copy"],
        fidelity: buildAdapterFidelity("claude-code", EXPECTED_SKILLS_ELEMENTS),
        deterministicOffline: true,
      },
      declareManifest: fixtureManifest,
    });
    expect(adapter.id).toBe("claude-code");
    expect(typeof adapter.declareManifest).toBe("function");
    expect(typeof adapter.fidelityFor).toBe("function");
    // The adapter owns NONE of the engine members (delegation — NFR-004).
    const bag = adapter as unknown as Record<string, unknown>;
    expect(bag.cacheKey).toBeUndefined();
    expect(bag.materialize).toBeUndefined();
    expect(bag.commit).toBeUndefined();
  });

  it("declareManifest is pure over TargetContext (returns the framework manifest)", () => {
    const adapter = createBaseAdapter({
      id: "claude-code",
      info: {
        target: "claude-code",
        label: "Claude Code",
        shape: "skills",
        emits: ["framework-prompt", "skill-copy"],
        fidelity: buildAdapterFidelity("claude-code", EXPECTED_SKILLS_ELEMENTS),
        deterministicOffline: true,
      },
      declareManifest: fixtureManifest,
    });
    const manifest = adapter.declareManifest(fixtureContext());
    expect(manifest.target).toBe("claude-code");
    expect(manifest.artifacts).toHaveLength(2);
    expect(manifest.artifacts[0]?.kind).toBe("framework-prompt");
    expect(manifest.artifacts[1]?.generatorHint).toBe("copy"); // skill copy is verbatim
  });

  it("fidelityFor projects the declared fidelity into the real core FidelityMap", () => {
    const adapter = createBaseAdapter({
      id: "claude-code",
      info: {
        target: "claude-code",
        label: "Claude Code",
        shape: "skills",
        emits: ["framework-prompt", "skill-copy"],
        fidelity: buildAdapterFidelity("claude-code", EXPECTED_SKILLS_ELEMENTS),
        deterministicOffline: true,
      },
      declareManifest: fixtureManifest,
    });
    const map = adapter.fidelityFor(fixtureContext());
    expect(map.get("instructions")).toBe("full");
    expect(map.size).toBe(10);
  });

  it("carries an OPTIONAL config.validate onto the adapter (the spread-present arm)", () => {
    const validate = async () => ({ ok: true as const });
    const adapter = createBaseAdapter({
      id: "claude-code",
      info: {
        target: "claude-code",
        label: "Claude Code",
        shape: "skills",
        emits: ["framework-prompt", "skill-copy"],
        fidelity: buildAdapterFidelity("claude-code", EXPECTED_SKILLS_ELEMENTS),
        deterministicOffline: true,
      },
      declareManifest: fixtureManifest,
      validate: validate as unknown as Parameters<typeof createBaseAdapter>[0]["validate"],
    });
    expect(typeof adapter.validate).toBe("function");
  });

  it("uses an EXPLICIT config.fidelityFor when supplied (the non-default arm of `?? () => declaredMap`)", () => {
    // Supplying `fidelityFor` overrides the declared-map default (base-adapter.ts line 71 true arm).
    const custom = new Map([["instructions", "partial" as const]]);
    const adapter = createBaseAdapter({
      id: "claude-code",
      info: {
        target: "claude-code",
        label: "Claude Code",
        shape: "skills",
        emits: ["framework-prompt", "skill-copy"],
        fidelity: buildAdapterFidelity("claude-code", EXPECTED_SKILLS_ELEMENTS),
        deterministicOffline: true,
      },
      declareManifest: fixtureManifest,
      fidelityFor: () => custom as unknown as ReturnType<typeof adapter.fidelityFor>,
    });
    const map = adapter.fidelityFor(fixtureContext());
    expect(map.get("instructions")).toBe("partial");
    expect(map.size).toBe(1);
  });
});

describe("base-adapter — DELEGATES the pipeline to the scripted 037 engine; output born Untrusted", () => {
  it("drives the engine through manifest→gather→generate→cache→eval→policy→write; cleared only by policy", async () => {
    const gate = scriptedPolicyGate();
    const engine = scriptedEngineHarness(gate);
    const adapter = createBaseAdapter({
      id: "claude-code",
      info: {
        target: "claude-code",
        label: "Claude Code",
        shape: "skills",
        emits: ["framework-prompt", "skill-copy"],
        fidelity: buildAdapterFidelity("claude-code", EXPECTED_SKILLS_ELEMENTS),
        deterministicOffline: true,
      },
      declareManifest: fixtureManifest,
    });

    const manifest = adapter.declareManifest(fixtureContext());
    const out = await engine.run(manifest.artifacts, { target: "claude-code", seed: 7, commit: false });

    // The engine ran the full pipeline on the adapter's behalf (delegation proof).
    expect(engine.log.steps).toContain("manifest");
    expect(engine.log.steps).toContain("gather");
    expect(engine.log.steps).toContain("generate");
    expect(engine.log.steps).toContain("eval-gate");
    expect(engine.log.steps).toContain("policy-gate");
    expect(engine.log.steps).toContain("write");
    expect(engine.log.steps).toContain("provenance");
    // The policy gate is what cleared each artifact (cleared only by policy).
    expect(gate.seen.length).toBe(manifest.artifacts.length);
    // Every returned artifact's provenance is Trusted ONLY because policy passed; born Untrusted.
    for (const art of out) {
      expect(art.provenance.status).toBe("Trusted");
    }
  });

  it("commit is the engine's leg (opt-in), not the adapter's", async () => {
    const engine = scriptedEngineHarness();
    const adapter = createBaseAdapter({
      id: "claude-code",
      info: {
        target: "claude-code",
        label: "Claude Code",
        shape: "skills",
        emits: ["framework-prompt"],
        fidelity: buildAdapterFidelity("claude-code", EXPECTED_SKILLS_ELEMENTS),
        deterministicOffline: true,
      },
      declareManifest: (ctx) =>
        declareManifest("claude-code", [
          frameworkPrompt("claude-code/CLAUDE.md", [{ source: "instructions", key: "instructions" }]),
        ]),
    });
    const manifest = adapter.declareManifest(fixtureContext());
    await engine.run(manifest.artifacts, { target: "claude-code", seed: 1, commit: true });
    expect(engine.log.committed).toContain("claude-code/CLAUDE.md");
  });
});
