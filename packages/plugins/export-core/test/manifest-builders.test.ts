/**
 * @ever-zero/export-core — REAL tests for the descriptor builders + manifest assembly + the export-purity
 * guard (`assertExportDescriptor`) + `brandArtifacts`. Each builder pins the right
 * `kind`/`generatorHint` (037's `decideStrategy` routing), and the purity guard throws on a `.ever/`
 * output path OR a `.ever/` sourceFact (Principle 1).
 */

import { describe, expect, it } from "vitest";
import {
  artifactDescriptor,
  frameworkPrompt,
  instructionsArtifact,
  skillCopy,
  toolModule,
  agentEntry,
  declareManifest,
  assertExportDescriptor,
} from "../src/manifest.js";
import { buildMaterializedArtifact, brandArtifacts } from "../src/artifact.js";

const FACT = [{ source: "instructions", key: "instructions" }] as const;

describe("descriptor builders — each pins the right (kind, generatorHint)", () => {
  it("frameworkPrompt -> framework-prompt / deterministic", () => {
    const d = frameworkPrompt("claude-code/CLAUDE.md", FACT);
    expect(d).toMatchObject({ kind: "framework-prompt", generatorHint: "deterministic", required: true });
  });

  it("instructionsArtifact -> instructions / deterministic", () => {
    expect(instructionsArtifact("x/AGENTS.md", FACT)).toMatchObject({
      kind: "instructions",
      generatorHint: "deterministic",
    });
  });

  it("skillCopy -> skill-copy / copy", () => {
    expect(skillCopy("x/SKILL.md", FACT)).toMatchObject({ kind: "skill-copy", generatorHint: "copy" });
  });

  it("toolModule -> tool-module / ai", () => {
    expect(toolModule("x/tool.ts", FACT)).toMatchObject({ kind: "tool-module", generatorHint: "ai" });
  });

  it("agentEntry -> agent-entry / ai", () => {
    expect(agentEntry("x/agent.ts", FACT)).toMatchObject({ kind: "agent-entry", generatorHint: "ai" });
  });

  it("artifactDescriptor honors an explicit required:false and freezes sourceFacts", () => {
    const d = artifactDescriptor("x/opt.md", "framework-prompt", "deterministic", FACT, {
      required: false,
    });
    expect(d.required).toBe(false);
    expect(Object.isFrozen(d.sourceFacts)).toBe(true);
  });
});

describe("declareManifest — assembles + asserts purity, carries nested", () => {
  it("returns a frozen manifest for export-pure descriptors (+ a nested manifest)", () => {
    const nested = declareManifest("claude-code", [frameworkPrompt("claude-code/sub.md", FACT)]);
    const manifest = declareManifest(
      "claude-code",
      [frameworkPrompt("claude-code/CLAUDE.md", FACT), skillCopy("claude-code/skills/t/SKILL.md", FACT)],
      [nested],
    );
    expect(manifest.target).toBe("claude-code");
    expect(manifest.artifacts).toHaveLength(2);
    expect(Object.isFrozen(manifest.artifacts)).toBe(true);
    expect(manifest.nested).toHaveLength(1);
  });

  it("omits `nested` when none is supplied", () => {
    const manifest = declareManifest("github", [frameworkPrompt("github/x.yaml", FACT)]);
    expect("nested" in manifest).toBe(false);
  });
});

describe("assertExportDescriptor — the export purity rule (Principle 1)", () => {
  it("accepts an output path OUTSIDE the data repo with facts-only sourceFacts", () => {
    expect(() => assertExportDescriptor(frameworkPrompt("out/CLAUDE.md", FACT))).not.toThrow();
  });

  it("THROWS when the output path is under .ever/", () => {
    expect(() => assertExportDescriptor(frameworkPrompt(".ever/CLAUDE.md", FACT))).toThrow(/under \.ever\//);
    expect(() => assertExportDescriptor(frameworkPrompt("nested/.ever/x.md", FACT))).toThrow(/under \.ever\//);
    expect(() => assertExportDescriptor(frameworkPrompt(".ever", FACT))).toThrow(/under \.ever\//);
  });

  it("THROWS when a sourceFact points under .ever/ (facts only)", () => {
    const bad = frameworkPrompt("out/x.md", [{ source: "state", key: ".ever/state.json" }]);
    expect(() => assertExportDescriptor(bad)).toThrow(/facts only/);
  });

  it("normalizes backslash paths before the .ever/ check (Windows)", () => {
    expect(() => assertExportDescriptor(frameworkPrompt(".ever\\CLAUDE.md", FACT))).toThrow(/under \.ever\//);
  });
});

describe("brandArtifacts — brands a set Untrusted (Principle 6)", () => {
  it("returns an Untrusted-branded copy of the artifact set", () => {
    const art = buildMaterializedArtifact({
      path: "out/CLAUDE.md",
      text: "hello",
      target: "claude-code",
      seed: 1,
      kind: "framework-prompt",
      sourceFacts: [{ source: "instructions", key: "instructions" }],
    });
    // `brandUntrusted` is a compile-time marker (runtime no-op), so the branded set carries the SAME
    // artifact content — the brand is a type-level firewall the toolkit never unwraps (Principle 6).
    const branded = brandArtifacts([art]) as unknown as Array<typeof art>;
    expect(branded).toHaveLength(1);
    expect(branded[0]!.path).toBe("out/CLAUDE.md");
  });
});
