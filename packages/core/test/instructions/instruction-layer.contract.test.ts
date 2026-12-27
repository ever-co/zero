/**
 * T015 — end-to-end contract over the whole instruction layer (041-agent-instructions; FR-005..FR-014;
 * native, generic phrasing).
 * @ever-zero/core · packages/core/test/instructions/instruction-layer.contract.test.ts
 *
 * Exercises the full pipeline over the vendored contract surface, all offline:
 *   1. LOCATE recognized files via the injected 036 ProjectLayout fake (recognizeInstructions);
 *   2. ROUTE the unified AGENTS.md into agent vs tooling sections (parseAgentsDocument);
 *   3. resolve PRECEDENCE + DE-DUP with the choice/merge logged (applyInstructionPrecedence);
 *   4. ASSEMBLE one byte-deterministic preamble in fixed slot order (assembleInstructionLayer);
 *   5. the preamble TEXT becomes the instruction portion of the existing Prompt path — DISTINCT
 *      from grounded data.
 *
 * PURE / offline / deterministic: scripted ProjectLayout fake + committed fixtures, no model/network.
 */

import { describe, it, expect } from "vitest";

import {
  recognizeInstructions,
  parseAgentsDocument,
  applyInstructionPrecedence,
  assembleInstructionLayer,
} from "../../src/instructions/index.js";
import type {
  InstructionPreamble,
  InstructionPrecedenceEvent,
  AgentsSection,
} from "../../src/instructions/index.js";
import type { StructuredPrompt } from "../../src/agent/agent-provider.js";
import {
  fakeProjectLayout,
  fakeBinding,
  loadBodyFromText,
  readFixture,
} from "./project-layout-fake.js";

// A small repo: a SOUL.md, a RULES.md, the sink, and a unified AGENTS.md carrying a duplicate rule.
const REPO = {
  "SOUL.md": readFixture("soul.md"),
  "RULES.md": readFixture("dup-rule/rules.md"), // carries "Always cite a source for every claim."
  "AGENTS.md": readFixture("dup-rule/AGENTS.md"), // also carries that rule, in a "## Rules" section
  ".ever/instructions.md": readFixture("dotever-instructions.md"),
};

function reader(bodies: Record<string, string>) {
  return (path: string): (() => Promise<string>) => loadBodyFromText(bodies[path] ?? "");
}

async function runPipeline(): Promise<{
  preamble: InstructionPreamble;
  events: InstructionPrecedenceEvent[];
  agentSections: readonly AgentsSection[];
}> {
  // 1. LOCATE
  const layout = fakeProjectLayout({
    instructions: [
      fakeBinding("instructions", ["SOUL.md", "RULES.md", "AGENTS.md", ".ever/instructions.md"]),
    ],
  });
  const located = await recognizeInstructions(layout, { readBody: reader(REPO), scope: "root" });

  // 2. ROUTE the unified AGENTS.md
  const doc = parseAgentsDocument("AGENTS.md", REPO["AGENTS.md"]);
  const agentSectionsRaw = doc.sections.filter((s) => s.route === "agent");

  // the sink + the read-only recognized files (drop the raw AGENTS.md file — it is routed by sections)
  const sink = located.find((f) => f.role === "instructions")!;
  const readOnly = located.filter((f) => f.role !== "instructions" && f.role !== "fallback");

  // 3. PRECEDENCE + DE-DUP (logged)
  const events: InstructionPrecedenceEvent[] = [];
  const resolved = await applyInstructionPrecedence({
    files: readOnly,
    agentSections: agentSectionsRaw,
    log: (e) => events.push(e),
  });

  // 4. ASSEMBLE
  const preamble = await assembleInstructionLayer({
    files: resolved.files,
    agentSections: resolved.agentSections,
    sink,
    scope: "root",
  });

  return { preamble, events, agentSections: resolved.agentSections };
}

describe("T015 · the instruction layer runs end-to-end over the contract surface", () => {
  it("locates → routes → de-dups (logged) → assembles a deterministic preamble", async () => {
    const a = await runPipeline();
    const b = await runPipeline();

    // assembled, in slot order, byte-deterministic
    expect(a.preamble.text).toBe(b.preamble.text);
    expect(a.preamble.contentHash).toBe(b.preamble.contentHash);
    expect(a.preamble.parts.map((p) => p.slot)).toEqual(
      [...a.preamble.parts.map((p) => p.slot)].sort((x, y) => x - y),
    );

    // identity precedes rules precedes the sink in the rendered text
    expect(a.preamble.text.indexOf("calm, precise support agent")).toBeLessThan(
      a.preamble.text.indexOf("Always cite a source for every claim."),
    );

    // the duplicate rule (in RULES.md AND the AGENTS.md "## Rules" section) is de-duped to once
    const occurrences =
      a.preamble.text.split("Always cite a source for every claim.").length - 1;
    expect(occurrences).toBe(1);
    expect(a.events.some((e) => e.kind === "deduped")).toBe(true);
  });

  it("the preamble text becomes the Prompt instruction portion, distinct from grounding", async () => {
    const { preamble } = await runPipeline();
    const grounded = { sources: ["doc://policy#1"] };
    const prompt: StructuredPrompt = {
      intent: { instructions: preamble.text, task: "answer" },
      grounding: grounded,
    };
    const intent = prompt.intent as { instructions: string };
    expect(intent.instructions).toBe(preamble.text);
    // grounding is a SEPARATE field — the instruction text never appears in it
    expect(JSON.stringify(prompt.grounding)).not.toContain("calm, precise support agent");
  });
});
