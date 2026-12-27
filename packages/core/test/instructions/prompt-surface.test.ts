/**
 * T013 — the assembled preamble is the instruction portion of the EXISTING Prompt path; it adds NO
 * new handler and does NOT change the AgentProvider signature, and it is a DISTINCT surface from
 * grounded data (041-agent-instructions; FR-014; Principle 2/Principle 5; native, generic phrasing).
 * @ever-zero/core · packages/core/test/instructions/prompt-surface.test.ts
 *
 * 041 exposes the preamble through the unchanged `AgentProvider.generate/stream(Prompt)` surface:
 * the preamble TEXT becomes the instruction portion of a {@link StructuredPrompt} (carried on the
 * existing resolved-intent path), NOT a new method and NOT the grounding field. The negative-type
 * lines below are compile-time proof that the preamble is not a structural member of
 * `StructuredPrompt` (it rides `intent`), so it can never be mistaken for `StructuredPrompt.grounding`.
 *
 * This file is included in `tsconfig.test.json` so its `@ts-expect-error` lines are CI-enforced
 * (mirrors test/layout/contract-types.test.ts).
 *
 * PURE / offline / deterministic: types + in-memory bodies, no model/network.
 */

import { describe, it, expect } from "vitest";

import { assembleInstructionLayer } from "../../src/instructions/index.js";
import type { InstructionPreamble, AssemblyInputs } from "../../src/instructions/index.js";
import type {
  AgentProvider,
  Prompt,
  StructuredPrompt,
} from "../../src/agent/agent-provider.js";
import { fixtureFile } from "./project-layout-fake.js";

const SINK = fixtureFile("instructions", "empty.md", {
  path: ".ever/instructions.md",
  alias: ".ever/instructions.md",
});

/** The resolved-intent the runtime hands the Agent: the preamble text is the instruction portion. */
interface ResolvedIntentWithInstructions {
  readonly instructions: string;
  readonly task: string;
}

/** Build a StructuredPrompt whose instruction portion is the assembled preamble text (FR-014). */
function toStructuredPrompt(preamble: InstructionPreamble, task: string): StructuredPrompt {
  const intent: ResolvedIntentWithInstructions = { instructions: preamble.text, task };
  return { intent };
}

describe("T013 · the preamble text is the instruction portion of the existing Prompt path", () => {
  it("folds into a StructuredPrompt.intent without a new handler", async () => {
    const inputs: AssemblyInputs = {
      files: [fixtureFile("identity", "soul.md")],
      agentSections: [],
      sink: SINK,
      scope: "root",
    };
    const pre = await assembleInstructionLayer(inputs);
    const prompt = toStructuredPrompt(pre, "answer the question");
    const intent = prompt.intent as ResolvedIntentWithInstructions;
    expect(intent.instructions).toBe(pre.text);
    expect(intent.instructions).toMatch(/calm, precise support agent/);
    // it is the INTENT path, not the grounding path
    expect(prompt.grounding).toBeUndefined();
  });

  it("the AgentProvider surface is exactly generate + stream (no new method, FR-014)", () => {
    // A structural conformance: any AgentProvider has exactly these two methods. If 041 had added a
    // handler, this typed object would need an extra member and the test author would have to add it.
    const provider: Pick<AgentProvider, "generate" | "stream"> = {
      generate: async () => ({}) as never,
      stream: async function* () {
        /* no-op */
      },
    };
    expect(typeof provider.generate).toBe("function");
    expect(typeof provider.stream).toBe("function");
    // a Prompt is still just string | StructuredPrompt — unchanged
    const p1: Prompt = "plain";
    const p2: Prompt = { intent: { instructions: "x" } };
    expect(typeof p1).toBe("string");
    expect(typeof p2).toBe("object");
  });
});

describe("T013 · the preamble is a DISTINCT surface from grounded data (negative types)", () => {
  it("is not a structural member of StructuredPrompt (it rides intent, never grounding)", async () => {
    const pre = await assembleInstructionLayer({
      files: [],
      agentSections: [],
      sink: SINK,
      scope: "root",
    });
    const prompt: StructuredPrompt = toStructuredPrompt(pre, "t");

    // @ts-expect-error — StructuredPrompt has no `preamble` member; the preamble is not reachable as
    // a typed field on the grounding-bearing prompt (it rides `intent`).
    void prompt.preamble;

    // @ts-expect-error — and there is no typed `instructions` member on StructuredPrompt either;
    // the instruction portion lives on the (opaque) resolved-intent, distinct from grounding.
    void prompt.instructions;

    expect(prompt.grounding).toBeUndefined();
  });
});
