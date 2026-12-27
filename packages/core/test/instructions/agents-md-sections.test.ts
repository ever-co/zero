/**
 * T007 — the unified, sectioned AGENTS.md parser routes ONLY agent sections into instruction
 * assembly (041-agent-instructions; FR-003/FR-004/FR-010; native, generic phrasing).
 * @ever-zero/core · packages/core/test/instructions/agents-md-sections.test.ts
 *
 * The 041 parser is RICHER than the 036 `splitAgentsMd` helper (which stays green, untouched): it
 * yields a structured `AgentsDocument` of `AgentsSection`s with per-section `route` + `routedBy`
 * provenance. Routing precedence is fenced-marker > recognized-heading > default('tooling'),
 * case-insensitive on headings. A plain AGENTS.md with no agent signal → `hasAgentSections=false`,
 * every section 'tooling'.
 *
 * The parser is PURE over the TEXT — the fs read that supplies the text is the kernel's job; tests
 * pass the committed fixture body directly. `parseAgentsDocument(path, content)` is the pure entry;
 * `isAgentSection` is the contract helper (U2 implements the ambient declaration).
 *
 * PURE / offline / deterministic: in-memory + committed-fixture text only, no network/model.
 */

import { describe, it, expect } from "vitest";

import {
  parseAgentsDocument,
  isAgentSection,
  AGENT_FENCE_OPEN,
} from "../../src/instructions/index.js";
import type { AgentsDocument } from "../../src/instructions/index.js";
import { readFixture } from "./project-layout-fake.js";

function agentSections(doc: AgentsDocument) {
  return doc.sections.filter((s) => s.route === "agent");
}
function toolingSections(doc: AgentsDocument) {
  return doc.sections.filter((s) => s.route === "tooling");
}

describe("T007 · the mixed AGENTS.md routes only its agent sections (fenced + heading)", () => {
  const content = readFixture("agents-md-mixed.md");

  it("parses into a document that has agent sections", () => {
    const doc = parseAgentsDocument("AGENTS.md", content);
    expect(doc.path).toBe("AGENTS.md");
    expect(doc.hasAgentSections).toBe(true);
    expect(agentSections(doc).length).toBeGreaterThan(0);
  });

  it("routes the fenced-marker region as 'agent' with routedBy 'fenced-marker' (highest precedence)", () => {
    const doc = parseAgentsDocument("AGENTS.md", content);
    const fenced = doc.sections.find((s) => s.routedBy === "fenced-marker");
    expect(fenced).toBeDefined();
    expect(fenced?.route).toBe("agent");
    expect(fenced?.body).toMatch(/greet the user by name/);
    // the fence delimiters themselves are not carried into the routed body
    expect(fenced?.body).not.toContain(AGENT_FENCE_OPEN);
  });

  it("routes a recognized-heading section as 'agent' with routedBy 'recognized-heading'", () => {
    const doc = parseAgentsDocument("AGENTS.md", content);
    const heading = doc.sections.find(
      (s) => s.routedBy === "recognized-heading" && /agent instructions/i.test(s.heading),
    );
    expect(heading).toBeDefined();
    expect(heading?.route).toBe("agent");
    expect(heading?.body).toMatch(/You are Support/);
  });

  it("keeps repo-tooling guidance OUT of the agent route (conservative default, D5)", () => {
    const doc = parseAgentsDocument("AGENTS.md", content);
    const agentText = agentSections(doc)
      .map((s) => s.body)
      .join("\n");
    expect(agentText).not.toMatch(/pnpm build/);
    expect(agentText).not.toMatch(/Open a PR/);
    const toolingText = toolingSections(doc)
      .map((s) => s.body)
      .join("\n");
    expect(toolingText).toMatch(/pnpm build/);
  });

  it("routes the 'Rules' heading as agent (recognized heading, case-insensitive)", () => {
    const doc = parseAgentsDocument("AGENTS.md", content);
    const rules = doc.sections.find((s) => /^rules$/i.test(s.heading));
    expect(rules?.route).toBe("agent");
    expect(rules?.routedBy).toBe("recognized-heading");
  });
});

describe("T007 · heading recognition is case-insensitive", () => {
  it("routes 'AGENT INSTRUCTIONS' the same as 'agent instructions'", () => {
    const upper = ["# AGENT INSTRUCTIONS", "Be calm and precise."].join("\n");
    const doc = parseAgentsDocument("AGENTS.md", upper);
    expect(doc.hasAgentSections).toBe(true);
    expect(doc.sections[0]?.route).toBe("agent");
    expect(doc.sections[0]?.routedBy).toBe("recognized-heading");
  });
});

describe("T007 · a plain AGENTS.md with no agent signal is all tooling (FR-010, D4)", () => {
  const content = readFixture("agents-md-no-sections.md");

  it("hasAgentSections=false and every section routes 'tooling'", () => {
    const doc = parseAgentsDocument("AGENTS.md", content);
    expect(doc.hasAgentSections).toBe(false);
    expect(agentSections(doc)).toHaveLength(0);
    expect(doc.sections.every((s) => s.route === "tooling")).toBe(true);
    expect(doc.sections.every((s) => s.routedBy === "default")).toBe(true);
  });
});

describe("T007 · isAgentSection mirrors the routing precedence (marker wins over heading)", () => {
  it("a fenced-marker section is agent-facing regardless of heading", () => {
    expect(isAgentSection({ heading: "Contributing", routedBy: "fenced-marker" })).toBe(true);
  });
  it("a recognized-heading section is agent-facing", () => {
    expect(isAgentSection({ heading: "Persona", routedBy: "recognized-heading" })).toBe(true);
  });
  it("a default-routed section is NOT agent-facing", () => {
    expect(isAgentSection({ heading: "Releases", routedBy: "default" })).toBe(false);
  });
});

describe("T007 · parsing is deterministic", () => {
  it("same text => structurally identical document", () => {
    const content = readFixture("agents-md-mixed.md");
    expect(parseAgentsDocument("AGENTS.md", content)).toEqual(
      parseAgentsDocument("AGENTS.md", content),
    );
  });
});

// [NEEDS CLARIFICATION] (T032 — route to Governance): the CLOSED recognized-heading TITLE SET is
// editorial; 041 ships the contract's interim minimal set as a swappable constant. The exact final
// vocabulary (and whether sites may add titles via ever.yml `instructions.agentsFile`) is open.
describe("T007 · recognized-heading vocabulary is an open clarification", () => {
  it.skip("TODO(NEEDS CLARIFICATION): the closed agent-heading title set is ratified", () => {
    expect(true).toBe(true);
  });
});
