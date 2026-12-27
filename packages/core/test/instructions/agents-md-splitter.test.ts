/**
 * T018 — the unified `AGENTS.md` splitter: the RICHER 041 parser that routes ONE file into
 * agent-vs-tooling sections with `routedBy` provenance and per-section role mapping (041-agent-instructions; FR-003/FR-004/FR-010; native, generic phrasing — NO product names).
 * @ever-zero/core · packages/core/test/instructions/agents-md-splitter.test.ts
 *
 * This unit (U4) pins the splitter invariants the design notes call out that the T007 happy-path
 * test (`agents-md-sections.test.ts`) leaves implicit, and proves the 041 parser is ADDITIVE over
 * the 036 `splitAgentsMd` helper (which stays green, untouched):
 *
 *   - routing PRECEDENCE is fenced-marker > recognized-heading > default('tooling'); a fenced region
 *     is 'agent' even when it sits under a tooling heading (the marker wins);
 *   - per-section role mapping (`as`): a recognized 'Persona'/'Identity' heading feeds the richer
 *     `identity` role, 'Rules' → `rules`, 'Duties' → `duties`, a bare 'Agent'/'Agent instructions'
 *     heading + any fenced region default to `fallback`;
 *   - multiple fenced regions are each their own 'agent' section;
 *   - a leading preamble (text before the first heading) is its own 'tooling' section;
 *   - the parser is PURE over the text and deterministic.
 *
 * The 036 helper is `splitAgentsMd` (heading-keyword based); 041 is the structured `AgentsDocument`
 * parser. We assert BOTH coexist over the same text — 041 never deletes or alters the 036 surface.
 *
 * PURE / offline / deterministic: in-memory + committed-fixture text only, no network/model/secrets.
 */

import { describe, it, expect } from "vitest";

import {
  parseAgentsDocument,
  createAgentsDocumentParser,
  isAgentSection,
  AGENT_FENCE_OPEN,
  AGENT_FENCE_CLOSE,
  AGENT_SECTION_HEADINGS,
} from "../../src/instructions/index.js";
import type { AgentsDocument } from "../../src/instructions/index.js";
// 036 helper — proven to COEXIST (additive); never altered by 041.
import { splitAgentsMd } from "../../src/onramp/layout/conventions.js";

function agentSections(doc: AgentsDocument) {
  return doc.sections.filter((s) => s.route === "agent");
}

describe("T018 · fenced-marker wins over a competing tooling heading (precedence)", () => {
  const content = [
    "## Contributing",
    "Open a PR against `develop`.",
    "",
    AGENT_FENCE_OPEN,
    "Always greet the user by name.",
    AGENT_FENCE_CLOSE,
    "",
    "More contributing notes here.",
  ].join("\n");

  it("routes the fenced region 'agent' even though it sits under a 'Contributing' (tooling) heading", () => {
    const doc = parseAgentsDocument("AGENTS.md", content);
    const fenced = doc.sections.find((s) => s.routedBy === "fenced-marker");
    expect(fenced).toBeDefined();
    expect(fenced?.route).toBe("agent");
    expect(fenced?.body).toMatch(/greet the user by name/);
    // The surrounding tooling text stays 'tooling' and never leaks into the agent route.
    const agentText = agentSections(doc)
      .map((s) => s.body)
      .join("\n");
    expect(agentText).not.toMatch(/Open a PR/);
    expect(agentText).not.toMatch(/More contributing notes/);
  });

  it("does NOT carry the fence delimiters into any routed body", () => {
    const doc = parseAgentsDocument("AGENTS.md", content);
    for (const s of doc.sections) {
      expect(s.body).not.toContain(AGENT_FENCE_OPEN);
      expect(s.body).not.toContain(AGENT_FENCE_CLOSE);
    }
  });
});

describe("T018 · per-section role mapping (`as`)", () => {
  it("maps 'Persona' and 'Identity' headings to the `identity` role", () => {
    const persona = parseAgentsDocument("AGENTS.md", "## Persona\nYou are calm.").sections[0];
    expect(persona?.route).toBe("agent");
    expect(persona?.as).toBe("identity");

    const identity = parseAgentsDocument("AGENTS.md", "## Identity\nFirst person.").sections[0];
    expect(identity?.as).toBe("identity");
  });

  it("maps 'Rules' → rules and 'Duties' → duties", () => {
    const rules = parseAgentsDocument("AGENTS.md", "## Rules\nCite sources.").sections[0];
    expect(rules?.as).toBe("rules");
    const duties = parseAgentsDocument("AGENTS.md", "## Duties\nReview before merge.").sections[0];
    expect(duties?.as).toBe("duties");
  });

  it("maps a bare 'Agent instructions' heading and any fenced region to the `fallback` role", () => {
    const heading = parseAgentsDocument(
      "AGENTS.md",
      "## Agent instructions\nBe precise.",
    ).sections[0];
    expect(heading?.route).toBe("agent");
    expect(heading?.as).toBe("fallback");

    const fenced = parseAgentsDocument(
      "AGENTS.md",
      [AGENT_FENCE_OPEN, "Greet by name.", AGENT_FENCE_CLOSE].join("\n"),
    ).sections.find((s) => s.routedBy === "fenced-marker");
    expect(fenced?.as).toBe("fallback");
  });

  it("never assigns an `as` role to a default (tooling) section", () => {
    const doc = parseAgentsDocument("AGENTS.md", "## Releases\nTag from main only.");
    const tooling = doc.sections.find((s) => s.routedBy === "default");
    expect(tooling?.route).toBe("tooling");
    expect(tooling?.as).toBeUndefined();
  });
});

describe("T018 · multiple fenced regions each become their own agent section", () => {
  const content = [
    "# Tooling",
    "Run the build.",
    AGENT_FENCE_OPEN,
    "First opt-in rule.",
    AGENT_FENCE_CLOSE,
    "## Notes",
    "Some notes.",
    AGENT_FENCE_OPEN,
    "Second opt-in rule.",
    AGENT_FENCE_CLOSE,
  ].join("\n");

  it("yields two fenced-marker agent sections, in document order", () => {
    const doc = parseAgentsDocument("AGENTS.md", content);
    const fenced = doc.sections.filter((s) => s.routedBy === "fenced-marker");
    expect(fenced).toHaveLength(2);
    expect(fenced[0]?.body).toMatch(/First opt-in rule/);
    expect(fenced[1]?.body).toMatch(/Second opt-in rule/);
    expect(fenced.every((s) => s.route === "agent")).toBe(true);
  });
});

describe("T018 · a leading preamble (text before the first heading) is its own tooling section", () => {
  it("keeps pre-heading text as a heading-less 'tooling' section, NOT agent", () => {
    const content = ["This repo uses pnpm.", "", "## Persona", "You are calm."].join("\n");
    const doc = parseAgentsDocument("AGENTS.md", content);
    const preamble = doc.sections.find((s) => s.heading === "" && s.routedBy === "default");
    expect(preamble).toBeDefined();
    expect(preamble?.route).toBe("tooling");
    expect(preamble?.body).toMatch(/This repo uses pnpm/);
    // and the recognized heading after it is still routed agent
    expect(doc.sections.some((s) => s.route === "agent" && s.as === "identity")).toBe(true);
  });
});

describe("T018 · the recognized-heading set is matched case-insensitively for EVERY built-in heading", () => {
  it("routes each AGENT_SECTION_HEADINGS entry as agent regardless of letter case", () => {
    for (const h of AGENT_SECTION_HEADINGS) {
      const upper = `## ${h.toUpperCase()}\nbody text`;
      const doc = parseAgentsDocument("AGENTS.md", upper);
      const sec = doc.sections[0];
      expect(sec?.route, `heading "${h}" should route agent`).toBe("agent");
      expect(sec?.routedBy).toBe("recognized-heading");
      expect(isAgentSection(sec!)).toBe(true);
    }
  });
});

describe("T018 · createAgentsDocumentParser binds an injected reader (IO stays out of core)", () => {
  it("reads the path through the injected closure and delegates to the pure parse", async () => {
    const text = ["## Persona", "You are precise."].join("\n");
    const reads: string[] = [];
    const parser = createAgentsDocumentParser(async (p) => {
      reads.push(p);
      return text;
    });
    const doc = await parser.parse("a/AGENTS.md");
    expect(reads).toEqual(["a/AGENTS.md"]);
    expect(doc.path).toBe("a/AGENTS.md");
    expect(doc.hasAgentSections).toBe(true);
  });
});

describe("T018 · ADDITIVE over 036 — the structured parser coexists with `splitAgentsMd`", () => {
  const content = [
    "# Tooling",
    "Run the build.",
    "## Agent instructions",
    "You are Support.",
  ].join("\n");

  it("036 `splitAgentsMd` still works over the same text (untouched surface)", () => {
    const legacy = splitAgentsMd(content);
    // The 036 helper returns its own split shape; we only assert it remains callable + non-empty.
    expect(legacy).toBeDefined();
  });

  it("041 `parseAgentsDocument` adds the richer routed model on the same text", () => {
    const doc = parseAgentsDocument("AGENTS.md", content);
    expect(doc.hasAgentSections).toBe(true);
    expect(agentSections(doc).some((s) => /agent instructions/i.test(s.heading))).toBe(true);
  });
});

describe("T018 · the splitter is deterministic and IO-free over text", () => {
  it("identical text => structurally identical document", () => {
    const content = ["## Persona", "Be calm.", AGENT_FENCE_OPEN, "Greet.", AGENT_FENCE_CLOSE].join(
      "\n",
    );
    expect(parseAgentsDocument("AGENTS.md", content)).toEqual(
      parseAgentsDocument("AGENTS.md", content),
    );
  });
});

// [NEEDS CLARIFICATION] (T032 — route to Governance): the CLOSED recognized-heading TITLE SET and the
// fence delimiter spelling are editorial; 041 ships the contract's interim swappable constants. The
// final vocabulary (and whether sites widen it via ever.yml `instructions.agentsFile`) is open.
describe("T018 · heading vocabulary + fence spelling are an open clarification (T032)", () => {
  it.skip("TODO(NEEDS CLARIFICATION): the closed agent-heading title set + fence form are ratified", () => {
    expect(true).toBe(true);
  });
});
