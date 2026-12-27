/**
 * @ever-zero/export-openai — T021 tools-ai.test.ts (TDD: written to FAIL first).
 *
 * Role: a `tools/search.yaml` with NO 1:1 framework map is generated to the target's typed tool form
 * through 037's CONSTRAINED AI path — the same `AgentProvider` the web render uses. The adapter
 * supplies ONLY the constrained shape/prompt (`generatorHint: 'ai'`); it embeds NO generation engine of
 * its own. The offline `AgentProvider` body is pinned reproducible by `(target, dataVersion, seed)`,
 * and the produced artifact rides out `Untrusted` until the policy gate clears it.
 *
 * FR/CON: FR-006 (non-1:1 tools via the AI path), NFR-003 (reproducible by (target,dataVersion,seed)),
 *   NFR-004 (owns no engine), 037 FR-007 (the AI path is the same render engine), acceptance #4.
 */

import { describe, expect, it } from "vitest";
import {
  toolAiDescriptors,
  declareOpenaiManifest,
  openaiAdapter,
} from "../src/index.js";
import {
  fixtureContext,
  offlineAgentProvider,
  scriptedEngineHarness,
  scriptedPolicyGate,
  text,
} from "./fixtures/fakes.js";

describe("export-openai — non-1:1 tools route through 037's constrained AI path", () => {
  it("declares one tool-module per recognized tool with the AI hint (constrained shape only)", () => {
    const descriptors = toolAiDescriptors(fixtureContext());
    const tool = descriptors.find((d) => d.kind === "tool-module");
    expect(tool).toBeDefined();
    // The adapter sets a-priori STRATEGY = ai (037's decideStrategy routes it to the AgentProvider).
    expect(tool!.generatorHint).toBe("ai");
    // The constrained shape is sourced from the recognized tool FACT (never bytes, never .ever/).
    expect(tool!.sourceFacts.some((r) => r.source === "tool" && r.key === "search")).toBe(true);
    // The Agents-SDK tool body is Python (the artifact LANGUAGE).
    expect(tool!.path.endsWith(".py")).toBe(true);
    expect(tool!.path.replace(/\\/g, "/").startsWith(".ever/")).toBe(false);
  });

  it("the manifest threads the recognized tool through the AI path (delegated, not engine-owned)", () => {
    const manifest = declareOpenaiManifest(fixtureContext());
    const aiTools = manifest.artifacts.filter(
      (a) => a.kind === "tool-module" && a.generatorHint === "ai",
    );
    expect(aiTools.length).toBeGreaterThan(0);
    // The adapter owns NO generation engine member — only declares descriptors.
    const bag = openaiAdapter as unknown as Record<string, unknown>;
    expect(bag.generate).toBeUndefined();
    expect(bag.render).toBeUndefined();
  });

  it("the AI body is produced by the AgentProvider, pinned by (target, dataVersion, seed)", async () => {
    const provider = offlineAgentProvider();
    const run = async (seed: number, dataVersion: string) => {
      const engine = scriptedEngineHarness(scriptedPolicyGate(), provider);
      const manifest = openaiAdapter.declareManifest(fixtureContext());
      const ai = manifest.artifacts.filter((a) => a.generatorHint === "ai");
      return engine.run(ai, { target: "openai", seed, commit: false, dataVersion });
    };
    // The AgentProvider IS called for the AI tool (the adapter delegates generation to 037).
    const out = await run(11, "dv-1");
    expect(provider.calls.length).toBeGreaterThan(0);
    const body = text(out[0]!.bytes);
    expect(body).toContain("@function_tool"); // the Agents-SDK typed tool form
    expect(body).toContain("seed=11");
    expect(body).toContain("dataVersion=dv-1");

    // Reproducible: same (target, dataVersion, seed) -> identical body.
    const again = await run(11, "dv-1");
    expect(text(again[0]!.bytes)).toBe(body);
    // A different seed/dataVersion changes the pinned body (it is a function of those inputs).
    const other = await run(12, "dv-1");
    expect(text(other[0]!.bytes)).not.toBe(body);
  });

  it("the AI artifact is born Untrusted and cleared only by the policy gate", async () => {
    const gate = scriptedPolicyGate();
    const engine = scriptedEngineHarness(gate);
    const manifest = openaiAdapter.declareManifest(fixtureContext());
    const ai = manifest.artifacts.filter((a) => a.generatorHint === "ai");
    const out = await engine.run(ai, { target: "openai", seed: 1, commit: false });
    expect(gate.seen.length).toBe(ai.length);
    for (const a of out) {
      expect(a.provenance.status).toBe("Trusted"); // Trusted ONLY because policy passed
      expect(a.provenance.path).toBe("ai");
    }
  });
});
