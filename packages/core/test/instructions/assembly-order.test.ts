/**
 * T008 — the deterministic assembler folds inputs into ONE preamble in fixed slot order, with a
 * byte-identical text + contentHash across runs (041-agent-instructions; FR-007/FR-008;
 * LOAD-BEARING INVARIANT; native, generic phrasing).
 * @ever-zero/core · packages/core/test/instructions/assembly-order.test.ts
 *
 * Assembly is a DETERMINISTIC ordered concatenation — NEVER a model call (Principle 3 boundary):
 * slot 1 identity → 2 rules → (3 inherited rules) → 4 duties → 5 AGENTS.md agent sections →
 * 6 framing → 7 sink (wins). Identical inputs ⇒ a byte-identical `text` + `contentHash`. The parts
 * carry `git diff`-grade provenance ordered by slot (then appearance). `compareBySlot` is the
 * contract comparator (U2 implements the ambient declaration).
 *
 * PURE / offline / deterministic: in-memory inputs + committed-fixture bodies, no model/network.
 */

import { describe, it, expect } from "vitest";

import {
  assembleInstructionLayer,
  compareBySlot,
  ROLE_SLOT,
} from "../../src/instructions/index.js";
import type {
  AssemblyInputs,
  AgentsSection,
  InstructionPreamble,
} from "../../src/instructions/index.js";
import { fixtureFile } from "./project-layout-fake.js";

const AGENT_SECTION: AgentsSection = {
  heading: "Agent instructions",
  body: "You are Support. Be calm and precise; never invent facts.",
  route: "agent",
  routedBy: "recognized-heading",
  as: "fallback",
};

function fullInputs(): AssemblyInputs {
  return {
    files: [
      fixtureFile("identity", "soul.md"),
      fixtureFile("rules", "rules.md"),
      fixtureFile("duties", "duties.md"),
      fixtureFile("framing", "prompt.md"),
    ],
    agentSections: [AGENT_SECTION],
    sink: fixtureFile("instructions", "dotever-instructions.md", {
      path: ".ever/instructions.md",
      alias: ".ever/instructions.md",
    }),
    scope: "root",
  };
}

async function assemble(inputs: AssemblyInputs): Promise<InstructionPreamble> {
  return assembleInstructionLayer(inputs);
}

describe("T008 · the assembler emits parts in fixed slot order 1→7 (FR-007)", () => {
  it("orders the contributing parts by ascending slot", async () => {
    const pre = await assemble(fullInputs());
    const slots = pre.parts.map((p) => p.slot);
    expect(slots).toEqual([...slots].sort((a, b) => a - b));
    // identity(1) precedes rules(2) precedes duties(4) precedes agent sections(5) precedes framing(6) precedes sink(7)
    const roleAt = (slot: number) => pre.parts.find((p) => p.slot === slot)?.role;
    expect(roleAt(1)).toBe("identity");
    expect(roleAt(2)).toBe("rules");
    expect(roleAt(4)).toBe("duties");
    expect(roleAt(5)).toBe("fallback");
    expect(roleAt(6)).toBe("framing");
    expect(roleAt(7)).toBe("instructions");
  });

  it("renders the text in the same slot order (identity body precedes rules precedes sink)", async () => {
    const pre = await assemble(fullInputs());
    expect(pre.text).toMatch(/calm, precise support agent/);
    expect(pre.text.indexOf("calm, precise support agent")).toBeLessThan(
      pre.text.indexOf("Always cite a source"),
    );
    expect(pre.text.indexOf("Always cite a source")).toBeLessThan(
      pre.text.indexOf("resolve the user's issue"), // the sink body, last
    );
  });

  it("each part records the path/heading it came from (provenance, FR-008)", async () => {
    const pre = await assemble(fullInputs());
    const sinkPart = pre.parts.find((p) => p.role === "instructions");
    expect(sinkPart?.from).toBe(".ever/instructions.md");
    const agentPart = pre.parts.find((p) => p.slot === 5);
    expect(agentPart?.from).toContain("Agent instructions");
  });
});

describe("T008 · the preamble is byte-stable across runs at the same inputs (FR-008, Principle 4)", () => {
  it("two runs produce a byte-identical text + contentHash", async () => {
    const a = await assemble(fullInputs());
    const b = await assemble(fullInputs());
    expect(a.text).toBe(b.text);
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.contentHash).toMatch(/\S/); // a non-empty stable hash
  });

  it("a different input set yields a different contentHash (the hash tracks content)", async () => {
    const a = await assemble(fullInputs());
    const lessInputs: AssemblyInputs = { ...fullInputs(), agentSections: [], files: [
      fixtureFile("identity", "soul.md"),
    ] };
    const b = await assemble(lessInputs);
    expect(b.contentHash).not.toBe(a.contentHash);
  });
});

describe("T008 · compareBySlot is the deterministic slot comparator", () => {
  it("orders by ascending slot", () => {
    const lo = { slot: ROLE_SLOT.identity, role: "identity" as const, from: "SOUL.md" };
    const hi = { slot: ROLE_SLOT.instructions, role: "instructions" as const, from: ".ever/instructions.md" };
    expect(compareBySlot(lo, hi)).toBeLessThan(0);
    expect(compareBySlot(hi, lo)).toBeGreaterThan(0);
    expect(compareBySlot(lo, lo)).toBe(0);
  });
});
