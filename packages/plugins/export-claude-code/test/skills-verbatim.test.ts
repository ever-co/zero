/**
 * @ever-zero/export-claude-code — T014 skills-verbatim.test.ts (TDD: written to FAIL first).
 *
 * Role: Claude Code shares Ever Zero's Agent-Skills SKILL.md format, so every portable skill is declared
 * with `generatorHint: 'copy'` and ships BYTE-FOR-BYTE via 037's copy strategy (`copySkill`) — zero
 * translation, the AgentProvider is NEVER called for a skill. The skill-copy descriptor's output path
 * lands OUTSIDE the data repo and its source fact references the skill (never a .ts, never `.ever/`).
 *
 * FR/CON: FR-003 (verbatim skills), Principle 3 (`copy` for a 1:1 map; never AI-touched),
 *   Principle 1 (a copied skill is a build artifact, never a fact), NFR-004 (delegation).
 */

import { describe, expect, it } from "vitest";
import { declareClaudeCodeManifest, skillCopyDescriptors } from "../src/index.js";
import {
  fixtureContext,
  fixtureSkillBytes,
  recordingAgentProvider,
  scriptedEngineHarness,
  scriptedPolicyGate,
} from "./fixtures/fakes.js";

describe("export-claude-code — skills copied verbatim (copy strategy, never AI)", () => {
  it("emits one skill-copy descriptor per recognized skill, hint 'copy'", () => {
    const descriptors = skillCopyDescriptors(fixtureContext());
    expect(descriptors.length).toBe(1);
    const triage = descriptors[0]!;
    expect(triage.kind).toBe("skill-copy");
    expect(triage.generatorHint).toBe("copy");
    // Output path is target-relative + outside the data repo; source is the skill FACT.
    expect(/skills\/triage\/SKILL\.md$/.test(triage.path)).toBe(true);
    expect(triage.path.replace(/\\/g, "/").startsWith(".ever/")).toBe(false);
    expect(triage.sourceFacts.some((r) => r.source === "skill" && r.key === "triage")).toBe(true);
  });

  it("drops skills that the layout does not recognize (honest, present-only)", () => {
    // A context whose layout has NO skills -> no skill-copy descriptors.
    const emptyLayout = { where: () => undefined };
    const descriptors = skillCopyDescriptors(fixtureContext({ layout: emptyLayout }));
    expect(descriptors).toHaveLength(0);
  });

  it("ships the SKILL.md byte-for-byte and never calls the AgentProvider for a skill", async () => {
    const provider = recordingAgentProvider();
    const engine = scriptedEngineHarness(scriptedPolicyGate(), provider);
    const manifest = declareClaudeCodeManifest(fixtureContext());
    const skillDescriptors = manifest.artifacts.filter((a) => a.kind === "skill-copy");
    expect(skillDescriptors.length).toBe(1);

    const out = await engine.run(skillDescriptors, { target: "claude-code", seed: 0, commit: false });
    const skill = out.find((a) => /skills\/triage\/SKILL\.md$/.test(a.path));
    expect(skill).toBeDefined();
    // Byte-for-byte identical to the on-disk fixture skill (verbatim copy).
    expect(Array.from(skill!.bytes)).toEqual(Array.from(fixtureSkillBytes("triage")));
    // The copy strategy ran; the AgentProvider was NEVER called for a skill.
    expect(engine.log.strategies).toContainEqual({ path: skill!.path, strategy: "copy" });
    expect(provider.calls).toHaveLength(0);
  });
});
