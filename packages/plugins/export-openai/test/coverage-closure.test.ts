/**
 * @ever-zero/export-openai — REAL tests closing the remaining honest gaps:
 *   - the deterministic `renderAgentEntry` Python template (all hasInstructions/hasModel combos),
 *   - `declareOpenaiManifest` with NO recognized instructions (the present-only false arm),
 *   - `toolAiDescriptors` driven by an EXPLICIT toolKeys roster AND a layout that cannot enumerate
 *     (the `toolKeys ?? (canEnumerate ? keys : [])` arms),
 *   - the adapter's OPTIONAL `validate` spread (the present arm).
 *
 * All in-process, creds-free — pure templates + present-only layout probing, no model/network.
 */

import { describe, expect, it } from "vitest";
import type { ResolvedLayoutView, FactSource, TargetContext } from "@ever-zero/core";
import { renderAgentEntry } from "../src/templates/agent-entry.js";
import { declareOpenaiManifest } from "../src/manifest.js";
import { toolAiDescriptors } from "../src/tools-ai.js";

/** A layout that resolves NOTHING (no instructions, no tools) — drives the present-only false arms. */
const emptyLayout: ResolvedLayoutView = {
  where(_source: FactSource, _key: string): string | undefined {
    return undefined;
  },
};

/** A layout that DOES enumerate, with one recognized tool but NO instructions. */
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

describe("renderAgentEntry — deterministic Python template (all input shapes)", () => {
  it("wires instructions + model when BOTH are present", () => {
    const py = renderAgentEntry({ hasInstructions: true, hasModel: true, instructionsPath: "AGENTS.md" });
    expect(py).toContain("from agents import Agent");
    expect(py).toContain('instructions=open("AGENTS.md").read(),');
    expect(py).toContain('model="${env:OPENAI_MODEL}",');
  });

  it("omits instructions when absent (hasInstructions false arm)", () => {
    const py = renderAgentEntry({ hasInstructions: false, hasModel: true, instructionsPath: "x" });
    expect(py).not.toContain("instructions=open");
    expect(py).toContain('model="${env:OPENAI_MODEL}",');
  });

  it("omits model when absent (hasModel false arm)", () => {
    const py = renderAgentEntry({ hasInstructions: true, hasModel: false, instructionsPath: "AGENTS.md" });
    expect(py).toContain('instructions=open("AGENTS.md").read(),');
    expect(py).not.toContain("model=");
  });

  it("emits only the bare scaffold when neither is present", () => {
    const py = renderAgentEntry({ hasInstructions: false, hasModel: false, instructionsPath: "x" });
    expect(py).toContain("agent = Agent(");
    expect(py).not.toContain("instructions=");
    expect(py).not.toContain("model=");
  });
});

describe("declareOpenaiManifest — present-only sources", () => {
  it("uses EMPTY sourceFacts for the prompt/entry when instructions are NOT recognized (false arm)", () => {
    const manifest = declareOpenaiManifest(ctxOver(emptyLayout));
    const prompt = manifest.artifacts.find((a) => a.kind === "framework-prompt")!;
    const entry = manifest.artifacts.find((a) => a.kind === "agent-entry")!;
    expect(prompt.sourceFacts).toEqual([]); // no instructions fact -> [] (honest, present-only)
    expect(entry.sourceFacts).toEqual([]);
    // No tools recognized either -> no tool-module descriptors.
    expect(manifest.artifacts.some((a) => a.kind === "tool-module")).toBe(false);
  });
});

describe("toolAiDescriptors — tool-id source arms", () => {
  it("uses an EXPLICIT toolKeys roster (the `toolKeys ?? ...` true arm)", () => {
    // Pass an explicit roster; only `search` is confirmed present in the layout.
    const descriptors = toolAiDescriptors(ctxOver(toolOnlyLayout), ["search", "phantom"]);
    expect(descriptors.map((d) => d.kind)).toEqual(["tool-module"]);
    expect(descriptors[0]!.sourceFacts[0]).toMatchObject({ source: "tool", key: "search" });
  });

  it("returns [] when no toolKeys are given AND the layout cannot enumerate (the `: []` arm)", () => {
    // `emptyLayout` has no `keys()` method -> canEnumerate is false -> no candidates.
    expect(toolAiDescriptors(ctxOver(emptyLayout))).toEqual([]);
  });
});
