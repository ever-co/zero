/**
 * @ever-zero/export-cursor — T030 export-deterministic.test.ts (TDD: written to FAIL first).
 *
 * Role: a creds-free, byte-stable export of the prose-shape fixture agent emits the Cursor-native
 * artifact for the 1:1 elements (the dominant framework-prompt + the assembled instructions file),
 * DETERMINISTICALLY — no model call for a 1:1 element — sourced present-only from the recognized
 * instructions FACT. The adapter sets the a-priori `generatorHint` (`deterministic`) and DELEGATES the
 * generation to the scripted 037 engine (it owns no engine); the AgentProvider is never called.
 *
 * FR/CON: FR-002 (declares its manifest), FR-008 (deterministic 1:1), NFR-003 (byte-stable), NFR-004
 *   (delegation). STRATEGY vocab is the authoritative deterministic|copy|ai.
 */

import { describe, expect, it } from "vitest";
import {
  CURSOR_PROMPT_PATH,
  CURSOR_INSTRUCTIONS_PATH,
  cursorAdapter,
  declareCursorManifest,
} from "../src/index.js";
import {
  fixtureContext,
  fixtureLayout,
  offlineAgentProvider,
  scriptedEngineHarness,
  scriptedPolicyGate,
  text,
} from "./fixtures/fakes.js";

describe("export-cursor — deterministic, byte-stable prose export", () => {
  it("declares the dominant framework-prompt + the instructions file deterministically (1:1)", () => {
    const manifest = declareCursorManifest(fixtureContext());
    expect(manifest.target).toBe("cursor");
    const prompt = manifest.artifacts.find((a) => a.path === CURSOR_PROMPT_PATH);
    const instr = manifest.artifacts.find((a) => a.path === CURSOR_INSTRUCTIONS_PATH);
    expect(prompt?.kind).toBe("framework-prompt");
    expect(instr?.kind).toBe("instructions");
    expect(prompt?.generatorHint).toBe("deterministic");
    expect(instr?.generatorHint).toBe("deterministic");
    // Sourced from the instructions FACT (present), never a .ts, never under .ever/.
    expect(prompt?.sourceFacts.some((r) => r.source === "instructions")).toBe(true);
    expect(instr?.sourceFacts.some((r) => r.source === "instructions")).toBe(true);
  });

  it("sources facts present-only (honest): no instructions fact => empty sourceFacts", () => {
    const empty = fixtureLayout();
    // Remove the instructions origin by building a layout that lacks it.
    const ctx = fixtureContext({
      layout: {
        where: (source, key) =>
          source === "instructions" ? undefined : empty.where(source, key),
      },
    });
    const manifest = declareCursorManifest(ctx);
    const prompt = manifest.artifacts.find((a) => a.path === CURSOR_PROMPT_PATH);
    expect(prompt?.sourceFacts).toEqual([]);
  });

  it("the adapter declares the same manifest (a 037 MaterializationTarget)", () => {
    const a = cursorAdapter.declareManifest(fixtureContext());
    const b = declareCursorManifest(fixtureContext());
    expect(a.artifacts.map((x) => x.path)).toEqual(b.artifacts.map((x) => x.path));
  });

  it("produces byte-stable output across runs with no model call for the 1:1 elements", async () => {
    const provider = offlineAgentProvider();
    const run = async () => {
      const engine = scriptedEngineHarness(scriptedPolicyGate(), provider);
      const manifest = cursorAdapter.declareManifest(fixtureContext());
      const det = manifest.artifacts.filter((a) => a.generatorHint === "deterministic");
      return engine.run(det, { target: "cursor", seed: 7, commit: false });
    };
    const first = await run();
    const second = await run();
    expect(first.map((a) => a.path)).toEqual(second.map((a) => a.path));
    for (let i = 0; i < first.length; i += 1) {
      expect(text(second[i]!.bytes)).toBe(text(first[i]!.bytes));
    }
    expect(provider.calls).toHaveLength(0);
  });

  it("every artifact lands OUTSIDE the data repo", async () => {
    const engine = scriptedEngineHarness();
    const manifest = cursorAdapter.declareManifest(fixtureContext());
    const out = await engine.run(manifest.artifacts, { target: "cursor", seed: 1, commit: false });
    for (const a of out) {
      expect(a.path.replace(/\\/g, "/").startsWith(".ever/")).toBe(false);
    }
  });
});
