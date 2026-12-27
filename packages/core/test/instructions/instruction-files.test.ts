/**
 * T006 — the recognized instruction-file SET is exactly the generic family, with the fixed
 * role→alias→slot mapping and the canonical writable sink (041-agent-instructions;
 * FR-001/FR-002/FR-012; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/instructions/instruction-files.test.ts
 *
 * This pins the CONTRACT DATA that every downstream unit reads: the closed `InstructionRole`
 * family (identity/rules/duties/framing/fallback/instructions), the built-in recognized aliases
 * (SOUL.md→identity, RULES.md→rules, DUTIES.md→duties, PROMPT.md→framing, AGENTS.md→fallback,
 * .ever/instructions.md→instructions), the fixed assembly slots (1/2/4/5/6/7), and the canonical
 * sink role. It also exercises the `roleForAlias` resolver (U2 implements the ambient contract
 * declaration). No exported string may name a product (the dedicated guard lives in T030).
 *
 * PURE / offline / deterministic: data + the pure `roleForAlias` resolver only.
 */

import { describe, it, expect } from "vitest";

import {
  BUILTIN_ALIASES,
  ROLE_SLOT,
  CANONICAL_SINK_ROLE,
  roleForAlias,
} from "../../src/instructions/index.js";
import type { InstructionRole } from "../../src/instructions/index.js";

const ALL_ROLES: readonly InstructionRole[] = [
  "identity",
  "rules",
  "duties",
  "framing",
  "fallback",
  "instructions",
];

describe("T006 · the recognized instruction-file set is the generic family (FR-001/FR-002)", () => {
  it("InstructionRole is exactly identity/rules/duties/framing/fallback/instructions", () => {
    const roles = new Set(BUILTIN_ALIASES.map((a) => a.role));
    expect([...roles].sort()).toEqual([...ALL_ROLES].sort());
    expect(roles.size).toBe(6); // closed family — no extra role
  });

  it("BUILTIN_ALIASES maps each conventional filename to its generic role", () => {
    const byRole = new Map(BUILTIN_ALIASES.map((a) => [a.role, a.filename]));
    expect(byRole.get("identity")).toBe("SOUL.md");
    expect(byRole.get("rules")).toBe("RULES.md");
    expect(byRole.get("duties")).toBe("DUTIES.md");
    expect(byRole.get("framing")).toBe("PROMPT.md");
    expect(byRole.get("fallback")).toBe("AGENTS.md");
    expect(byRole.get("instructions")).toBe(".ever/instructions.md");
  });

  it("ROLE_SLOT is the fixed slot map 1/2/4/5/6/7 (slot 3 is reserved for inherited rules)", () => {
    expect(ROLE_SLOT.identity).toBe(1);
    expect(ROLE_SLOT.rules).toBe(2);
    expect(ROLE_SLOT.duties).toBe(4);
    expect(ROLE_SLOT.fallback).toBe(5);
    expect(ROLE_SLOT.framing).toBe(6);
    expect(ROLE_SLOT.instructions).toBe(7);
    // slot 3 belongs to inherited rules, not to a standalone role
    expect(Object.values(ROLE_SLOT)).not.toContain(3);
  });

  it("the canonical writable sink is the 'instructions' role at the last slot", () => {
    expect(CANONICAL_SINK_ROLE).toBe("instructions");
    expect(ROLE_SLOT[CANONICAL_SINK_ROLE]).toBe(7);
  });
});

describe("T006 · roleForAlias resolves a recognized filename to its role (U2)", () => {
  it("resolves every built-in alias to its role", () => {
    for (const { role, filename } of BUILTIN_ALIASES) {
      expect(roleForAlias(filename)).toBe(role);
    }
  });

  it("resolves a bare-basename form of the sink path too (.ever/instructions.md → instructions)", () => {
    expect(roleForAlias(".ever/instructions.md")).toBe("instructions");
    // the sink may be located by its basename inside a sub-agent dir; the basename still resolves
    expect(roleForAlias("instructions.md")).toBe("instructions");
  });

  it("returns undefined for an unrecognized filename (a code artifact is never an instruction)", () => {
    expect(roleForAlias("README.md")).toBeUndefined();
    expect(roleForAlias("not-an-instruction.ts")).toBeUndefined();
    expect(roleForAlias("")).toBeUndefined();
  });
});

describe("T006 · no exported instruction-file constant names a product (NFR-007)", () => {
  it("every recognized filename is a generic convention, never a product attribution", () => {
    const text = JSON.stringify(BUILTIN_ALIASES).toLowerCase();
    for (const product of ["openai", "anthropic", "claude", "gemini", "vercel", "langchain"]) {
      expect(text).not.toContain(product);
    }
  });
});
