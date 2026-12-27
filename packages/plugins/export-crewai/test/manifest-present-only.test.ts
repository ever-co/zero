/**
 * @ever-zero/export-crewai — REAL tests for the present-only manifest arm + the tool-id source arms:
 *   - declareCrewaiManifest with NO recognized instructions -> empty sourceFacts (honest false arm),
 *   - toolAiDescriptors driven by an EXPLICIT toolKeys roster AND by a non-enumerable layout.
 */

import { describe, expect, it } from "vitest";
import type { ResolvedLayoutView, FactSource, TargetContext } from "@ever-zero/core";
import { declareCrewaiManifest } from "../src/manifest.js";
import { toolAiDescriptors } from "../src/tools-ai.js";

const emptyLayout: ResolvedLayoutView = {
  where(_source: FactSource, _key: string): string | undefined {
    return undefined;
  },
};

const toolOnlyLayout: ResolvedLayoutView & { keys(source: FactSource): readonly string[] } = {
  where(source: FactSource, key: string): string | undefined {
    return source === "tool" && key === "search" ? "tools/search.yaml" : undefined;
  },
  keys(source: FactSource): readonly string[] {
    return source === "tool" ? ["search"] : [];
  },
};

function ctxOver(layout: ResolvedLayoutView): TargetContext {
  return { layout, config: { model: "dev-model" }, capabilities: new Set(["instructions", "tools"]) };
}

describe("declareCrewaiManifest — present-only sources", () => {
  it("uses EMPTY sourceFacts for the prompt + agent-entry when no instructions recognized", () => {
    const manifest = declareCrewaiManifest(ctxOver(emptyLayout));
    const prompt = manifest.artifacts.find((a) => a.kind === "framework-prompt")!;
    const entry = manifest.artifacts.find((a) => a.kind === "agent-entry")!;
    expect(prompt.sourceFacts).toEqual([]);
    expect(entry.sourceFacts).toEqual([]);
    expect(manifest.artifacts.some((a) => a.kind === "tool-module")).toBe(false);
  });
});

describe("toolAiDescriptors — tool-id source arms", () => {
  it("uses an EXPLICIT toolKeys roster (the `toolKeys ?? ...` true arm)", () => {
    const descriptors = toolAiDescriptors(ctxOver(toolOnlyLayout), ["search", "phantom"]);
    expect(descriptors.map((d) => d.kind)).toEqual(["tool-module"]);
    expect(descriptors[0]!.sourceFacts[0]).toMatchObject({ source: "tool", key: "search" });
  });

  it("returns [] when no toolKeys are given AND the layout cannot enumerate (the `: []` arm)", () => {
    expect(toolAiDescriptors(ctxOver(emptyLayout))).toEqual([]);
  });
});
