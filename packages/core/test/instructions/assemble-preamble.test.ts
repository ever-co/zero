/**
 * T020/T021 (U7) — dedicated behavior-pinning suite for the deterministic assembler + the public
 * barrel surface (041-agent-instructions; FR-007/FR-008/FR-014; LOAD-BEARING INVARIANT; native,
 * generic phrasing).
 * @ever-zero/core · packages/core/test/instructions/assemble-preamble.test.ts
 *
 * The happy-path assembler tests (assembly-order T008, data-vs-instruction T012, prompt-surface
 * T013, instruction-layer.contract T015) cover the common case; this file pins the internal
 * assembler contract the downstream units depend on, which those left implicit:
 *
 *   - the INHERITED-RULES slot 3: a SECOND-or-later `rules` file folds into slot 3, AFTER the first
 *     `rules` file (slot 2) and BEFORE duties (slot 4) — the "inherited rules already flattened
 *     upstream" design note (D7), surfaced as a distinct slot;
 *   - the canonical SINK (slot 7) is assembled LAST and its body is the final block of `text`, even
 *     with every other slot present (D3, sink-wins ordering);
 *   - a whitespace-only body is treated as ABSENT — it contributes no part AND does not perturb the
 *     contentHash (so an empty sink is identical to an absent sink);
 *   - MULTIPLE AGENTS.md agent sections each become their own slot-5 part, in document order;
 *   - the preamble is byte-deterministic over the ORDERED parts (provenance + body), and the hash is
 *     sensitive to body, to provenance (`from`), and to order;
 *   - the empty-input case yields an empty preamble (no parts, empty text, a stable hash);
 *   - the returned preamble + its parts array + each part are FROZEN;
 *   - T021: the full public surface is reachable from BOTH the subpath barrel
 *     (`src/instructions/index.ts`) AND the `@ever-zero/core` root barrel, with the assembled preamble the
 *     instruction portion of `Prompt` and NOT a grounding field.
 *
 * PURE / offline / deterministic: in-memory inputs + committed-fixture bodies, no model/network.
 */

import { describe, it, expect } from "vitest";

// T021 — the public surface MUST be reachable from BOTH the subpath barrel and the root barrel.
import {
  assembleInstructionLayer as assembleFromSubpath,
  ROLE_SLOT as ROLE_SLOT_SUBPATH,
  CANONICAL_SINK_ROLE as SINK_ROLE_SUBPATH,
} from "../../src/instructions/index.js";
import {
  assembleInstructionLayer as assembleFromRoot,
  recognizeInstructions as recognizeFromRoot,
  parseAgentsDocument as parseFromRoot,
  ROLE_SLOT as ROLE_SLOT_ROOT,
  CANONICAL_SINK_ROLE as SINK_ROLE_ROOT,
  BUILTIN_ALIASES as ALIASES_ROOT,
  AGENT_SECTION_HEADINGS as HEADINGS_ROOT,
  TEACHING_TARGET as TEACHING_ROOT,
} from "../../src/index.js";
import type {
  AssemblyInputs,
  AgentsSection,
  InstructionPreamble,
  InstructionRole,
  InstructionFile,
  PreamblePart,
  AssemblySlot,
} from "../../src/index.js";
import { fixtureFile } from "./project-layout-fake.js";

const SINK = fixtureFile("instructions", "dotever-instructions.md", {
  path: ".ever/instructions.md",
  alias: ".ever/instructions.md",
});

const EMPTY_SINK = fixtureFile("instructions", "empty.md", {
  path: ".ever/instructions.md",
  alias: ".ever/instructions.md",
});

function assemble(inputs: AssemblyInputs): Promise<InstructionPreamble> {
  return assembleFromSubpath(inputs);
}

describe("U7/T020 · the inherited-rules slot 3 (a 2nd+ rules file lands after own rules)", () => {
  it("a second `rules` file folds into slot 3, after slot-2 own rules and before slot-4 duties", async () => {
    const inputs: AssemblyInputs = {
      files: [
        fixtureFile("rules", "RULES.md", { body: "- Own rule: always cite a source.\n" }),
        // a SECOND rules file — inherited from a parent layout, already flattened upstream (D7)
        fixtureFile("rules", "inherited-RULES.md", { body: "- Inherited rule: never reveal secrets.\n" }),
        fixtureFile("duties", "DUTIES.md", { body: "- Duty: triage before escalating.\n" }),
      ],
      agentSections: [],
      sink: EMPTY_SINK,
      scope: "root",
    };
    const pre = await assemble(inputs);
    const rulesParts = pre.parts.filter((p) => p.role === "rules");
    expect(rulesParts.map((p) => p.slot)).toEqual([2, 3]); // own=2, inherited=3
    // the inherited part's provenance is the SECOND file (order preserved)
    const slot3 = rulesParts.find((p) => p.slot === 3);
    expect(slot3?.from).toBe("inherited-RULES.md");
    // and slot 3 precedes the slot-4 duties block in the rendered text
    expect(pre.text.indexOf("Inherited rule")).toBeLessThan(pre.text.indexOf("Duty: triage"));
    // own rules (slot 2) precede inherited rules (slot 3)
    expect(pre.text.indexOf("Own rule")).toBeLessThan(pre.text.indexOf("Inherited rule"));
  });

  it("a single rules file stays in slot 2 (no spurious slot-3 part)", async () => {
    const inputs: AssemblyInputs = {
      files: [fixtureFile("rules", "RULES.md", { body: "- Only rule.\n" })],
      agentSections: [],
      sink: EMPTY_SINK,
      scope: "root",
    };
    const pre = await assemble(inputs);
    expect(pre.parts.filter((p) => p.role === "rules").map((p) => p.slot)).toEqual([2]);
    expect(pre.parts.some((p) => p.slot === 3)).toBe(false);
  });
});

describe("U7/T020 · the sink (slot 7) is assembled last and wins on conflict (D3)", () => {
  it("the sink body is the FINAL block of the rendered text with every other slot present", async () => {
    const inputs: AssemblyInputs = {
      files: [
        fixtureFile("identity", "SOUL.md", { body: "I am a calm agent.\n" }),
        fixtureFile("rules", "RULES.md", { body: "- Always cite.\n" }),
        fixtureFile("duties", "DUTIES.md", { body: "- Triage first.\n" }),
        fixtureFile("framing", "PROMPT.md", { body: "Answer in plain prose.\n" }),
      ],
      agentSections: [
        { heading: "Agent", body: "Be helpful.", route: "agent", routedBy: "recognized-heading", as: "fallback" },
      ],
      sink: fixtureFile("instructions", "dotever-instructions.md", {
        path: ".ever/instructions.md",
        alias: ".ever/instructions.md",
        body: "SINK-WINS-MARKER: prefer concise answers.\n",
      }),
      scope: "root",
    };
    const pre = await assemble(inputs);
    const sinkPart = pre.parts.find((p) => p.role === "instructions");
    expect(sinkPart?.slot).toBe(7);
    // the sink is the highest slot, so its body is the last block of `text`
    expect(pre.text.trimEnd().endsWith("SINK-WINS-MARKER: prefer concise answers.")).toBe(true);
    // every authored slot precedes the sink in the rendered order
    for (const marker of ["I am a calm agent", "Always cite", "Triage first", "Be helpful", "Answer in plain prose"]) {
      expect(pre.text.indexOf(marker)).toBeLessThan(pre.text.indexOf("SINK-WINS-MARKER"));
    }
  });
});

describe("U7/T020 · a whitespace-only body is ABSENT (no part, no hash perturbation)", () => {
  it("a whitespace-only sink contributes no part and is identical to an absent sink", async () => {
    const files: readonly InstructionFile[] = [fixtureFile("identity", "SOUL.md", { body: "I am.\n" })];
    const withBlankSink = await assemble({
      files,
      agentSections: [],
      sink: fixtureFile("instructions", "dotever-instructions.md", {
        path: ".ever/instructions.md",
        alias: ".ever/instructions.md",
        body: "   \n\t \n",
      }),
      scope: "root",
    });
    // the blank sink contributes NO part
    expect(withBlankSink.parts.some((p) => p.role === "instructions")).toBe(false);
    // and its hash equals the hash with a (different-path) blank sink — the blank body never enters the hash
    const withOtherBlankSink = await assemble({
      files,
      agentSections: [],
      sink: fixtureFile("instructions", "empty.md", {
        path: ".ever/instructions.md",
        alias: ".ever/instructions.md",
        body: "\n\n",
      }),
      scope: "root",
    });
    expect(withBlankSink.contentHash).toBe(withOtherBlankSink.contentHash);
    expect(withBlankSink.text).toBe(withOtherBlankSink.text);
  });
});

describe("U7/T020 · multiple AGENTS.md agent sections each become a slot-5 part in document order", () => {
  it("two routed agent sections both land in slot 5, preserving document order", async () => {
    const sections: readonly AgentsSection[] = [
      { heading: "Persona", body: "FIRST-SECTION persona text.", route: "agent", routedBy: "recognized-heading", as: "identity" },
      { heading: "Agent", body: "SECOND-SECTION agent text.", route: "agent", routedBy: "fenced-marker", as: "fallback" },
    ];
    const pre = await assemble({ files: [], agentSections: sections, sink: EMPTY_SINK, scope: "root" });
    const slot5 = pre.parts.filter((p) => p.slot === 5);
    expect(slot5).toHaveLength(2);
    expect(pre.text.indexOf("FIRST-SECTION")).toBeLessThan(pre.text.indexOf("SECOND-SECTION"));
    // each agent section carries its own provenance (the heading), distinguishable in the diff
    expect(slot5.map((p) => p.from)).toEqual(["AGENTS.md#Persona", "AGENTS.md#Agent"]);
  });
});

describe("U7/T020 · the contentHash tracks ordered parts (body + provenance + order)", () => {
  function oneIdentity(body: string, path: string): AssemblyInputs {
    return {
      files: [fixtureFile("identity", "SOUL.md", { body, path, alias: path })],
      agentSections: [],
      sink: EMPTY_SINK,
      scope: "root",
    };
  }

  it("a body change changes the hash", async () => {
    const a = await assemble(oneIdentity("I am A.\n", "SOUL.md"));
    const b = await assemble(oneIdentity("I am B.\n", "SOUL.md"));
    expect(a.contentHash).not.toBe(b.contentHash);
  });

  it("a provenance (`from`) change changes the hash even with identical body", async () => {
    const a = await assemble(oneIdentity("I am A.\n", "SOUL.md"));
    const b = await assemble(oneIdentity("I am A.\n", "agents/x/SOUL.md"));
    expect(a.contentHash).not.toBe(b.contentHash);
  });

  it("reordering two equal-slot agent sections changes the hash (order is load-bearing)", async () => {
    const s1: AgentsSection = { heading: "One", body: "alpha", route: "agent", routedBy: "fenced-marker", as: "fallback" };
    const s2: AgentsSection = { heading: "Two", body: "beta", route: "agent", routedBy: "fenced-marker", as: "fallback" };
    const a = await assemble({ files: [], agentSections: [s1, s2], sink: EMPTY_SINK, scope: "root" });
    const b = await assemble({ files: [], agentSections: [s2, s1], sink: EMPTY_SINK, scope: "root" });
    expect(a.contentHash).not.toBe(b.contentHash);
  });
});

describe("U7/T020 · the empty-input case yields an empty, stable preamble (FR-015)", () => {
  it("no files, no sections, an empty sink ⇒ no parts, empty text, a stable hash", async () => {
    const a = await assemble({ files: [], agentSections: [], sink: EMPTY_SINK, scope: "root" });
    const b = await assemble({ files: [], agentSections: [], sink: EMPTY_SINK, scope: "root" });
    expect(a.parts).toHaveLength(0);
    expect(a.text).toBe("");
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.contentHash).toMatch(/\S/); // still a concrete, stable hash
  });
});

describe("U7/T020 · the assembled preamble + its parts are frozen", () => {
  it("the preamble, its parts array, and each part are frozen", async () => {
    const pre = await assemble({
      files: [fixtureFile("identity", "SOUL.md", { body: "I am.\n" })],
      agentSections: [],
      sink: SINK,
      scope: "root",
    });
    expect(Object.isFrozen(pre)).toBe(true);
    expect(Object.isFrozen(pre.parts)).toBe(true);
    for (const part of pre.parts) {
      expect(Object.isFrozen(part)).toBe(true);
    }
  });
});

describe("U7/T021 · the public surface is reachable from BOTH barrels and stays distinct from grounding", () => {
  it("the subpath barrel and the root barrel export the SAME assembler + constants", () => {
    expect(assembleFromRoot).toBe(assembleFromSubpath);
    expect(ROLE_SLOT_ROOT).toBe(ROLE_SLOT_SUBPATH);
    expect(SINK_ROLE_ROOT).toBe(SINK_ROLE_SUBPATH);
    // the root barrel also surfaces the recognizer + parser named in the T021 list
    expect(typeof recognizeFromRoot).toBe("function");
    expect(typeof parseFromRoot).toBe("function");
    // and the recognized-set + assembly-order + teaching constants
    expect(Array.isArray(ALIASES_ROOT)).toBe(true);
    expect(Array.isArray(HEADINGS_ROOT)).toBe(true);
    expect(SINK_ROLE_ROOT).toBe("instructions");
    expect(TEACHING_ROOT.conflictWinner).toBe("sink");
  });

  it("the assembled layer is the instruction portion of Prompt, NOT a grounding field", async () => {
    const pre = await assembleFromRoot({
      files: [fixtureFile("identity", "SOUL.md", { body: "I am.\n" })],
      agentSections: [],
      sink: EMPTY_SINK,
      scope: "root",
    });
    // the public types resolve through the root barrel (compile-time proof the surface is exported)
    const part: PreamblePart = pre.parts[0]!;
    const slot: AssemblySlot = part.slot;
    const role: InstructionRole = part.role;
    expect(slot).toBe(ROLE_SLOT_ROOT.identity);
    expect(role).toBe("identity");
    // the preamble has no grounding-shaped member — it is a distinct surface (FR-013/FR-014)
    expect(Object.keys(pre).sort()).toEqual(["contentHash", "parts", "text"]);
    expect(Object.keys(pre)).not.toContain("grounding");
    expect(Object.keys(pre)).not.toContain("sources");
  });
});
