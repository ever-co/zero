/**
 * @ever-zero/export-claude-code — REAL test for the present-only manifest arm: when NO instructions are
 * recognized, the framework-prompt + instructions artifacts source from an EMPTY fact set (honest,
 * never invents an instructions fact) — manifest.ts the `instructionsPresent ? [...] : []` false arm.
 */

import { describe, expect, it } from "vitest";
import type { ResolvedLayoutView, FactSource, TargetContext } from "@ever-zero/core";
import { declareClaudeCodeManifest } from "../src/manifest.js";

const emptyLayout: ResolvedLayoutView = {
  where(_source: FactSource, _key: string): string | undefined {
    return undefined;
  },
};

function ctxOver(layout: ResolvedLayoutView): TargetContext {
  return { layout, config: { model: "dev-model" }, capabilities: new Set(["instructions", "skills"]) };
}

describe("declareClaudeCodeManifest — present-only sources", () => {
  it("uses EMPTY sourceFacts for the prompt + instructions artifacts when none recognized", () => {
    const manifest = declareClaudeCodeManifest(ctxOver(emptyLayout));
    const prompt = manifest.artifacts.find((a) => a.kind === "framework-prompt")!;
    const instr = manifest.artifacts.find((a) => a.kind === "instructions")!;
    expect(prompt.sourceFacts).toEqual([]);
    expect(instr.sourceFacts).toEqual([]);
    // No skills recognized either -> no skill-copy descriptors.
    expect(manifest.artifacts.some((a) => a.kind === "skill-copy")).toBe(false);
  });
});
