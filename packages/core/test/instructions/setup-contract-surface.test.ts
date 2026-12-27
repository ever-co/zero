/**
 * U1 (T001–T005) — instruction-layer SETUP + vendored-contract surface
 * (041-agent-instructions; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/instructions/setup-contract-surface.test.ts
 *
 * This unit only SCAFFOLDS the layer: it vendors the authoritative contract, mints the module tree
 * (recognize/agents-md/precedence/assemble as throwing stubs for red TDD), adds the `./instructions`
 * subpath export + the root barrel re-export, and lands the offline fixtures. So these tests assert:
 *
 *   - the vendored recognized-set DATA matches the contract (roles / aliases / slots / sink /
 *     teaching target), and is consumable through BOTH the subpath and the root barrel;
 *   - the design-companion `agent-instructions` name re-exports the same surface;
 *   - the not-yet-built entry points (recognize/parse/precedence/assemble) throw `not implemented`
 *     (red TDD — the algorithms land in later units);
 *   - the offline fixtures + the scripted `ProjectLayout` fake / `loadBody` closures load.
 *
 * PURE / offline / deterministic: in-memory + committed-fixture reads only, no network/model/secrets.
 */

import { describe, it, expect } from "vitest";

import {
  BUILTIN_ALIASES,
  ROLE_SLOT,
  CANONICAL_SINK_ROLE,
  AGENT_SECTION_HEADINGS,
  AGENT_FENCE_OPEN,
  AGENT_FENCE_CLOSE,
  TEACHING_TARGET,
  recognizeInstructions,
  parseAgentsDocument,
  applyInstructionPrecedence,
  assembleInstructionLayer,
} from "../../src/instructions/index.js";
import type { InstructionRole } from "../../src/instructions/index.js";

// The same names must be reachable through the @ever-zero/core root barrel (quickstart import style).
import {
  BUILTIN_ALIASES as BARREL_ALIASES,
  TEACHING_TARGET as BARREL_TEACHING_TARGET,
} from "../../src/index.js";

// The design-companion re-export name (data-model/quickstart reference it).
import {
  BUILTIN_ALIASES as COMPANION_ALIASES,
  ROLE_SLOT as COMPANION_ROLE_SLOT,
} from "../../src/instructions/agent-instructions.js";

import {
  fakeProjectLayout,
  fakeBinding,
  fixtureFile,
  readFixture,
} from "./project-layout-fake.js";

describe("U1 · vendored recognized-set DATA matches the contract (FR-002/FR-012)", () => {
  it("recognizes exactly the six generic roles via the built-in aliases", () => {
    const byRole = new Map<InstructionRole, string>(
      BUILTIN_ALIASES.map((a) => [a.role, a.filename]),
    );
    expect([...byRole.keys()].sort()).toEqual(
      ["duties", "fallback", "framing", "identity", "instructions", "rules"],
    );
    expect(byRole.get("identity")).toBe("SOUL.md");
    expect(byRole.get("rules")).toBe("RULES.md");
    expect(byRole.get("duties")).toBe("DUTIES.md");
    expect(byRole.get("framing")).toBe("PROMPT.md");
    expect(byRole.get("fallback")).toBe("AGENTS.md");
    expect(byRole.get("instructions")).toBe(".ever/instructions.md");
  });

  it("maps each role to its fixed assembly slot (identity=1 … sink=7)", () => {
    expect(ROLE_SLOT).toEqual({
      identity: 1,
      rules: 2,
      duties: 4,
      fallback: 5,
      framing: 6,
      instructions: 7,
    });
  });

  it("pins the canonical writable sink + teaching invariant (D3)", () => {
    expect(CANONICAL_SINK_ROLE).toBe("instructions");
    expect(ROLE_SLOT[CANONICAL_SINK_ROLE]).toBe(7); // the sink is assembled LAST
    expect(TEACHING_TARGET.writesTo).toBe(".ever/instructions.md");
    expect(TEACHING_TARGET.authoredFilesAreReadOnly).toBe(true);
    expect(TEACHING_TARGET.conflictWinner).toBe("sink");
  });

  it("ships the AGENTS.md recognized-heading set + the fenced opt-in markers", () => {
    expect(AGENT_SECTION_HEADINGS).toContain("agent instructions");
    expect(AGENT_SECTION_HEADINGS).toContain("rules");
    expect(AGENT_FENCE_OPEN).toBe("<!-- ever:agent -->");
    expect(AGENT_FENCE_CLOSE).toBe("<!-- /ever:agent -->");
  });
});

describe("U1 · the surface is reachable through the subpath, the barrel, and the companion name", () => {
  it("the root barrel re-exports the same recognized-set data", () => {
    expect(BARREL_ALIASES).toBe(BUILTIN_ALIASES);
    expect(BARREL_TEACHING_TARGET).toBe(TEACHING_TARGET);
  });

  it("the agent-instructions companion re-exports the same recognized-set data", () => {
    expect(COMPANION_ALIASES).toBe(BUILTIN_ALIASES);
    expect(COMPANION_ROLE_SLOT).toBe(ROLE_SLOT);
  });
});

describe("U1 · the entry points are exported callables (implemented in U2)", () => {
  // In U1 these were throwing `not implemented` stubs for red TDD; U2 (T006–T015) supplies the real
  // implementations, so this block now only asserts the SURFACE is present + callable. The behavior
  // is covered by the dedicated U2 suites (recognize/agents-md/precedence/assemble).
  it("recognize / parse / precedence / assemble are exported functions", () => {
    expect(typeof recognizeInstructions).toBe("function");
    expect(typeof parseAgentsDocument).toBe("function");
    expect(typeof applyInstructionPrecedence).toBe("function");
    expect(typeof assembleInstructionLayer).toBe("function");
  });
});

describe("U1 · the offline fixtures + scripted seams load (T005)", () => {
  it("the committed instruction fixtures read as declarative Markdown", () => {
    expect(readFixture("soul.md")).toMatch(/first person/i);
    expect(readFixture("rules.md")).toMatch(/Always cite a source/);
    expect(readFixture("duties.md")).toMatch(/Segregation of duties/);
    expect(readFixture("prompt.md")).toMatch(/Output format/i);
    expect(readFixture("agents-md-mixed.md")).toMatch(/ever:agent/);
    expect(readFixture("agents-md-no-sections.md")).not.toMatch(/ever:agent/);
    expect(readFixture("dotever-instructions.md")).toMatch(/greet the user by name/);
  });

  it("the whitespace-only fixture is effectively empty", () => {
    expect(readFixture("empty.md").trim()).toBe("");
  });

  it("the dup-rule pair carries the same constraint in a file AND an AGENTS.md section", () => {
    const rule = "Always cite a source for every claim.";
    expect(readFixture("dup-rule/rules.md")).toContain(rule);
    expect(readFixture("dup-rule/AGENTS.md")).toContain(rule);
  });

  it("the scripted ProjectLayout fake locates seeded instruction bindings", async () => {
    const layout = fakeProjectLayout({
      instructions: [fakeBinding("instructions", [".ever/instructions.md", "SOUL.md"])],
    });
    const bindings = layout.locate("instructions");
    expect(bindings).toHaveLength(1);
    expect(bindings[0]?.paths).toEqual([".ever/instructions.md", "SOUL.md"]);
    expect(layout.resolve("memory")).toBeUndefined(); // unseeded concept
  });

  it("the loadBody closure lazily reads a fixture body as DATA (Principle 5)", async () => {
    const file = fixtureFile("identity", "soul.md");
    expect(file.role).toBe("identity");
    expect(file.scope).toBe("root");
    await expect(file.loadBody()).resolves.toMatch(/first person/i);
  });
});
