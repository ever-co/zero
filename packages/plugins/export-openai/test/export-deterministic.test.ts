/**
 * @ever-zero/export-openai — T020 export-deterministic.test.ts (TDD: written to FAIL first).
 *
 * Role: a creds-free, byte-stable export of the code-shape fixture agent emits the OpenAI Agents SDK
 * artifact AS PYTHON TEXT for the 1:1 elements (identity/instructions/model/agent scaffold) — no model
 * call for a 1:1 element — valid against the target's public shape (a `.py` Agents-SDK program). The
 * adapter is TypeScript; the artifact LANGUAGE is Python ("another language"). The adapter sets the
 * a-priori `generatorHint` (`deterministic`) and DELEGATES the generation to the scripted 037 engine
 * (it owns no engine); the AgentProvider is never called for a 1:1 element.
 *
 * FR/CON: FR-002 (declares its manifest), FR-005 (deterministic 1:1 as Python text), NFR-003
 *   (byte-stable), NFR-004 (delegation). STRATEGY vocab is the authoritative deterministic|copy|ai.
 */

import { describe, expect, it } from "vitest";
import {
  OPENAI_AGENT_ENTRY_PATH,
  openaiAdapter,
  declareOpenaiManifest,
} from "../src/index.js";
import {
  fixtureContext,
  offlineAgentProvider,
  scriptedEngineHarness,
  scriptedPolicyGate,
  text,
} from "./fixtures/fakes.js";

describe("export-openai — deterministic, byte-stable export as Python text", () => {
  it("declares the agent-entry scaffold deterministically (1:1, no AI hint)", () => {
    const manifest = declareOpenaiManifest(fixtureContext());
    expect(manifest.target).toBe("openai");
    const entry = manifest.artifacts.find((a) => a.path === OPENAI_AGENT_ENTRY_PATH);
    expect(entry?.kind).toBe("agent-entry");
    // The agent scaffold (identity/instructions/model wiring) is a 1:1 element -> deterministic Python.
    expect(entry?.generatorHint).toBe("deterministic");
    // It is sourced from the instructions FACT (never a .ts, never under .ever/).
    expect(entry?.sourceFacts.some((r) => r.source === "instructions")).toBe(true);
  });

  it("the adapter declares the same manifest (a 037 MaterializationTarget)", () => {
    const a = openaiAdapter.declareManifest(fixtureContext());
    const b = declareOpenaiManifest(fixtureContext());
    expect(a.artifacts.map((x) => x.path)).toEqual(b.artifacts.map((x) => x.path));
  });

  it("produces byte-stable Python across runs with no model call for the 1:1 elements", async () => {
    const provider = offlineAgentProvider();
    const run = async () => {
      const gate = scriptedPolicyGate();
      const engine = scriptedEngineHarness(gate, provider);
      const manifest = openaiAdapter.declareManifest(fixtureContext());
      const det = manifest.artifacts.filter((a) => a.generatorHint === "deterministic");
      return engine.run(det, { target: "openai", seed: 7, commit: false });
    };
    const first = await run();
    const second = await run();
    expect(first.map((a) => a.path)).toEqual(second.map((a) => a.path));
    for (let i = 0; i < first.length; i += 1) {
      expect(text(second[i]!.bytes)).toBe(text(first[i]!.bytes));
    }
    // No AI call for any deterministic artifact.
    expect(provider.calls).toHaveLength(0);
  });

  it("the agent-entry artifact is Python text valid against the Agents-SDK public shape", async () => {
    const engine = scriptedEngineHarness();
    const manifest = openaiAdapter.declareManifest(fixtureContext());
    const det = manifest.artifacts.filter((a) => a.generatorHint === "deterministic");
    const out = await engine.run(det, { target: "openai", seed: 1, commit: false });
    const entry = out.find((a) => a.path === OPENAI_AGENT_ENTRY_PATH);
    expect(entry).toBeDefined();
    expect(entry!.path.endsWith(".py")).toBe(true); // the artifact LANGUAGE is Python
    const body = text(entry!.bytes);
    expect(body).toContain("from agents import Agent"); // the target's public surface
    expect(body).toContain("Agent(");
    // outside .ever/
    for (const a of out) {
      expect(a.path.replace(/\\/g, "/").startsWith(".ever/")).toBe(false);
    }
  });
});
