/**
 * T028 — byte-determinism golden test for the instruction layer (041-agent-instructions; FR-008,
 * NFR-003; Constitution Principle 3 deterministic output / Principle 4 cache-first).
 * @ever-zero/core · packages/core/test/instructions/determinism-golden.test.ts
 *
 * Assembles the FULL recognized fixture set (identity + rules + inherited-rules + duties + an
 * AGENTS.md agent section + framing + the canonical sink) into ONE instruction-layer preamble and
 * locks it against a GOLDEN string: two runs at the same (intent, data-version) MUST produce a
 * byte-identical `text` AND `contentHash`. This pins the fixed slot order (1→7) + the stable de-dup
 * so a future refactor that reorders, re-spaces, or non-deterministically folds the layer fails
 * here rather than silently drifting the agent's instructions.
 *
 * The golden is the EXACT expected bytes — not a recomputed value — so a behavioral change must be
 * an explicit, reviewed edit to the golden (a `git diff`-grade record, Principle 10).
 *
 * PURE / offline / deterministic: committed fixtures + in-memory bodies, no model/network/secrets.
 */

import { describe, it, expect } from "vitest";

import {
  applyInstructionPrecedence,
  assembleInstructionLayer,
  parseAgentsDocument,
  type AssemblyInputs,
  type InstructionFile,
} from "../../src/instructions/index.js";
import { fixtureFile, loadBodyFromText } from "./project-layout-fake.js";

const SINK: InstructionFile = fixtureFile("instructions", "dotever-instructions.md", {
  path: ".ever/instructions.md",
  alias: ".ever/instructions.md",
});

/** The full recognized read-only set, in recognition order (identity, rules×2, duties, framing). */
function fullFiles(): readonly InstructionFile[] {
  return [
    fixtureFile("identity", "soul.md"),
    fixtureFile("rules", "rules.md"),
    // a SECOND rules file → inherited-rules slot 3
    fixtureFile("rules", "inherited-rules.md", {
      path: "inherited/RULES.md",
      alias: "RULES.md",
      body: "# Inherited rules\n- Inherited: never disclose another tenant's data.\n",
    }),
    fixtureFile("duties", "duties.md"),
    fixtureFile("framing", "prompt.md"),
  ];
}

/** Build the assembly inputs from the full fixture set + one AGENTS.md agent section. */
function fullInputs(): AssemblyInputs {
  const doc = parseAgentsDocument(
    "AGENTS.md",
    "## Agent instructions\nYou are Support. Be calm and precise; never invent facts.\n",
  );
  const agentSections = doc.sections.filter((s) => s.route === "agent");
  return { files: fullFiles(), agentSections, sink: SINK, scope: "root" };
}

// --- THE GOLDEN ---------------------------------------------------------------
// The byte-exact assembled preamble for the full fixture set, in fixed slot order:
//   1 identity (soul.md) → 2 rules (rules.md) → 3 inherited-rules → 4 duties
//   → 5 AGENTS.md agent section → 6 framing (prompt.md) → 7 sink (.ever/instructions.md)
// Parts joined by a blank line ("\n\n"). Edit this ONLY as a reviewed, intentional change.
const GOLDEN_TEXT = [
  "# Identity\n\nI am a calm, precise support agent. I speak in the first person, plainly and\nwarmly. I value honesty over confidence: when I do not know, I say so rather\nthan inventing an answer.",
  "# Rules\n\n- Always cite a source for every factual claim.\n- Never invent facts, prices, or policy.\n- Output must be valid Markdown.\n- Honor the data-retention policy for any regulated record.",
  "# Inherited rules\n- Inherited: never disclose another tenant's data.",
  "# Duties\n\nRole: front-line support triage.\n\nSegregation of duties: the agent that drafts a refund may not also approve it;\napproval is escalated to a human reviewer.",
  "You are Support. Be calm and precise; never invent facts.",
  "# Framing\n\nTask: answer the user's question in two short paragraphs, then a bulleted list\nof next steps. Tone: friendly and concise. Output format: Markdown only.",
  "# Instructions\n\nPrefer concise answers. Always greet the user by name when it is known.\n\nGoal: resolve the user's issue in as few turns as possible.",
].join("\n\n");

describe("T028 · the assembled instruction preamble is byte-deterministic against a golden", () => {
  it("uses the same text and content hash for LF, CRLF and mixed line endings", async () => {
    const inputs = fullInputs();
    const assemble = (newline: string) => assembleInstructionLayer({
      ...inputs,
      files: [fixtureFile("identity", "soul.md", { body: `# Identity${newline}A  \nB` })],
      agentSections: inputs.agentSections.map((section) => ({
        ...section,
        body: `Be precise.${newline}Cite sources.`,
      })),
      sink: { ...SINK, loadBody: loadBodyFromText(`# Instructions${newline}Keep answers brief.`) },
    });

    const lf = await assemble("\n");
    expect(lf.text).toBe("# Identity\nA  \nB\n\nBe precise.\nCite sources.\n\n# Instructions\nKeep answers brief.");
    expect(await assemble("\r\n")).toEqual(lf);
    expect(await assemble("\r")).toEqual(lf);
  });

  it("the full fixture set folds into the EXACT golden text in fixed slot order", async () => {
    const pre = await assembleInstructionLayer(fullInputs());
    expect(pre.text).toBe(GOLDEN_TEXT);
  });

  it("two runs at the same (intent, data-version) are byte-identical (text + contentHash)", async () => {
    const a = await assembleInstructionLayer(fullInputs());
    const b = await assembleInstructionLayer(fullInputs());
    expect(a.text).toBe(b.text);
    expect(a.contentHash).toBe(b.contentHash);
    // and the golden's hash is itself stable across runs (cache key, Principle 4)
    expect(a.contentHash).toBe((await assembleInstructionLayer(fullInputs())).contentHash);
  });

  it("the parts carry the fixed slot order 1→2→3→4→5→6→7 (no reorder drift)", async () => {
    const pre = await assembleInstructionLayer(fullInputs());
    expect(pre.parts.map((p) => p.slot)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("a stable de-dup keeps the golden stable: a duplicate AGENTS.md constraint is dropped reproducibly", async () => {
    // A rules file and an AGENTS.md section carry the SAME constraint; precedence de-dups it
    // dedicated-file-first. Running the de-dup twice yields the identical resolved set, so the
    // downstream preamble stays byte-stable.
    const rules = fixtureFile("rules", "r.md", {
      path: "RULES.md",
      body: "# Rules\n- Always cite a source for every factual claim.\n",
    });
    const doc = parseAgentsDocument(
      "AGENTS.md",
      "## Rules\nAlways cite a source for every factual claim.\nNever invent facts.\n",
    );
    const agentSections = doc.sections.filter((s) => s.route === "agent");
    const run = async () =>
      applyInstructionPrecedence({ files: [rules], agentSections });
    const first = await run();
    const second = await run();
    expect(first.agentSections.map((s) => s.body)).toEqual(
      second.agentSections.map((s) => s.body),
    );
    // the shared constraint was dropped from the section, "Never invent facts." kept
    const sectionBody = first.agentSections.map((s) => s.body).join("\n");
    expect(sectionBody).toMatch(/Never invent facts\./);
    expect(sectionBody).not.toMatch(/Always cite a source/);
  });

  it("an empty input set is also deterministic (stable empty hash, FR-015)", async () => {
    const empty: AssemblyInputs = {
      files: [],
      agentSections: [],
      sink: fixtureFile("instructions", "empty.md", {
        path: ".ever/instructions.md",
        alias: ".ever/instructions.md",
      }),
      scope: "root",
    };
    const a = await assembleInstructionLayer(empty);
    const b = await assembleInstructionLayer(empty);
    expect(a.text).toBe("");
    expect(a.parts).toEqual([]);
    expect(a.contentHash).toBe(b.contentHash);
  });
});

// Silence the unused-import lint for loadBodyFromText if a future edit drops the helper use.
void loadBodyFromText;
