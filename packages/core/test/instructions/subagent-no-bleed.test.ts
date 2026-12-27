/**
 * T014 — a sub-agent's identity file scopes to THAT sub-agent, never bleeding into the root agent
 * (041-agent-instructions; D6/D7; native, generic phrasing).
 * @ever-zero/core · packages/core/test/instructions/subagent-no-bleed.test.ts
 *
 * Each directory scope assembles its OWN preamble. A sub-agent identity file (e.g. under an
 * `agents/<name>/` dir) carries `scope = { subAgent: '<name>' }`; recognizing for the root scope
 * MUST NOT pick it up, and recognizing for that sub-agent MUST pick it up but NOT the root's. The
 * scope round-trips onto every recognized `InstructionFile` and onto the AssemblyInputs.
 *
 * PURE / offline / deterministic: the scripted ProjectLayout fake + in-memory bodies, no model/network.
 */

import { describe, it, expect } from "vitest";

import { recognizeInstructions } from "../../src/instructions/index.js";
import type { InstructionScope } from "../../src/instructions/index.js";
import { fakeProjectLayout, fakeBinding, loadBodyFromText } from "./project-layout-fake.js";

const ROOT_SOUL = "SOUL.md";
const SUB_SOUL = "agents/support/SOUL.md";

function reader(bodies: Record<string, string>) {
  return (path: string): (() => Promise<string>) => loadBodyFromText(bodies[path] ?? "");
}

const BODIES = {
  [ROOT_SOUL]: "# Identity\nI am the ROOT agent.\n",
  [SUB_SOUL]: "# Identity\nI am the SUPPORT sub-agent.\n",
};

describe("T014 · a sub-agent SOUL.md scopes to that sub-agent, not root (D6/D7)", () => {
  it("the root scope recognizes only the root identity, not the sub-agent's", async () => {
    const layout = fakeProjectLayout({
      instructions: [fakeBinding("instructions", [ROOT_SOUL, SUB_SOUL])],
    });
    const files = await recognizeInstructions(layout, {
      readBody: reader(BODIES),
      scope: "root",
    });
    const identity = files.filter((f) => f.role === "identity");
    expect(identity).toHaveLength(1);
    expect(identity[0]?.path).toBe(ROOT_SOUL);
    expect(identity[0]?.scope).toBe("root");
    expect(files.some((f) => f.path === SUB_SOUL)).toBe(false); // no bleed into root
  });

  it("the sub-agent scope recognizes only its own identity, not the root's", async () => {
    const layout = fakeProjectLayout({
      instructions: [fakeBinding("instructions", [ROOT_SOUL, SUB_SOUL])],
    });
    const scope: InstructionScope = { subAgent: "support" };
    const files = await recognizeInstructions(layout, {
      readBody: reader(BODIES),
      scope,
    });
    const identity = files.filter((f) => f.role === "identity");
    expect(identity).toHaveLength(1);
    expect(identity[0]?.path).toBe(SUB_SOUL);
    expect(identity[0]?.scope).toEqual({ subAgent: "support" });
    expect(files.some((f) => f.path === ROOT_SOUL)).toBe(false); // root identity stays out
  });
});
