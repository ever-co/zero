/**
 * @ever-zero/export-claude-code — T013 export-deterministic.test.ts (TDD: written to FAIL first).
 *
 * Role: a creds-free, byte-stable export of the code-free fixture agent. The manifest declares the
 * Claude Code instruction + config (framework-prompt) slots DETERMINISTICALLY (1:1) — no model call
 * for a 1:1 element — plus one verbatim skill-copy slot; the produced bytes are valid against Claude
 * Code's public project shape (CLAUDE.md prose + skills/<n>/SKILL.md) and are STABLE across runs.
 *
 * The adapter sets the a-priori STRATEGY via `generatorHint` and DELEGATES the generation to the
 * scripted 037 engine (it owns no engine); the AgentProvider is never called for a 1:1 element.
 *
 * FR/CON: FR-002 (declares its manifest), FR-008 (deterministic 1:1), NFR-003 (byte-stable),
 *   NFR-004 (delegation). GRADING/strategy vocab is the authoritative deterministic|copy|ai.
 */

import { describe, expect, it } from "vitest";
import {
  CLAUDE_PROMPT_PATH,
  CLAUDE_INSTRUCTIONS_PATH,
  claudeCodeAdapter,
  declareClaudeCodeManifest,
} from "../src/index.js";
import {
  fixtureContext,
  recordingAgentProvider,
  scriptedEngineHarness,
  scriptedPolicyGate,
  text,
} from "./fixtures/fakes.js";

describe("export-claude-code — deterministic, byte-stable export", () => {
  it("declares the instruction + config slots deterministically (1:1, no AI hint)", () => {
    const manifest = declareClaudeCodeManifest(fixtureContext());
    expect(manifest.target).toBe("claude-code");
    const prompt = manifest.artifacts.find((a) => a.path === CLAUDE_PROMPT_PATH);
    const instructions = manifest.artifacts.find((a) => a.path === CLAUDE_INSTRUCTIONS_PATH);
    expect(prompt?.kind).toBe("framework-prompt");
    expect(prompt?.generatorHint).toBe("deterministic");
    expect(instructions?.kind).toBe("instructions");
    expect(instructions?.generatorHint).toBe("deterministic");
    // The 1:1 prompt is sourced from the instructions FACT (never a .ts, never under .ever/).
    expect(prompt?.sourceFacts.some((r) => r.source === "instructions")).toBe(true);
  });

  it("the adapter declares the same manifest (a 037 MaterializationTarget)", () => {
    const a = claudeCodeAdapter.declareManifest(fixtureContext());
    const b = declareClaudeCodeManifest(fixtureContext());
    expect(a.artifacts.map((x) => x.path)).toEqual(b.artifacts.map((x) => x.path));
  });

  it("produces byte-stable artifacts across runs with no model call for 1:1 elements", async () => {
    const provider = recordingAgentProvider();
    const run = async () => {
      const gate = scriptedPolicyGate();
      const engine = scriptedEngineHarness(gate, provider);
      const manifest = claudeCodeAdapter.declareManifest(fixtureContext());
      return engine.run(manifest.artifacts, { target: "claude-code", seed: 7, commit: false });
    };
    const first = await run();
    const second = await run();
    // Byte-stable: every artifact's bytes are identical across runs.
    expect(first.map((a) => a.path)).toEqual(second.map((a) => a.path));
    for (let i = 0; i < first.length; i += 1) {
      expect(text(second[i]!.bytes)).toBe(text(first[i]!.bytes));
    }
    // No AI call for any deterministic/copy artifact (the fixture has only 1:1 + copy slots).
    expect(provider.calls).toHaveLength(0);
  });

  it("produces a valid Claude Code project shape (CLAUDE.md + skills/<n>/SKILL.md, all outside .ever/)", async () => {
    const engine = scriptedEngineHarness();
    const manifest = claudeCodeAdapter.declareManifest(fixtureContext());
    const out = await engine.run(manifest.artifacts, { target: "claude-code", seed: 1, commit: false });
    const paths = out.map((a) => a.path);
    expect(paths).toContain(CLAUDE_PROMPT_PATH);
    expect(paths.some((p) => /skills\/.+\/SKILL\.md$/.test(p))).toBe(true);
    for (const p of paths) {
      expect(p.replace(/\\/g, "/").startsWith(".ever/")).toBe(false);
    }
  });
});
