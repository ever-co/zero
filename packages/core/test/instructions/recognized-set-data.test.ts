/**
 * T016 (U3) — the recognized-set DATA + the live contract helpers, pinned exactly per the vendored
 * contract (041-agent-instructions; FR-001/FR-002/FR-012; native, generic phrasing — no products).
 * @ever-zero/core · packages/core/test/instructions/recognized-set-data.test.ts
 *
 * U1 vendored the contract DATA and U2 supplied `roleForAlias`/`isAgentSection`/`compareBySlot`; this
 * unit (T016) PINS the DATA INTEGRITY + the helper semantics that downstream units depend on but that
 * the U1/U2 suites left implicit:
 *
 *   - `BUILTIN_ALIASES` is the closed generic family with NO duplicate role and NO duplicate filename;
 *   - `ROLE_SLOT` is TOTAL over `InstructionRole` and INJECTIVE (every role a distinct slot), every
 *     slot is a valid `AssemblySlot` (1..7), and slot 3 is reserved (inherited rules) — no role owns it;
 *   - `roleForAlias` resolves the recognized set CASE-SENSITIVELY (canonical capitalization, per the
 *     036 case policy default) — `SOUL.md` resolves, `soul.md`/`Soul.md`/`RULES.MD` do NOT (widening
 *     by case is a later ever.yml `instructions.aliases` opt-in, never a built-in);
 *   - `isAgentSection` is true for `fenced-marker`/`recognized-heading`, false for `default` (the
 *     marker/heading signal — not the heading text — decides, per the contract's `Pick`);
 *   - `compareBySlot` orders ascending by slot and is stable for equal slots (FR-008).
 *
 * PURE / offline / deterministic: contract data + the pure helpers only — no network/model/secrets.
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
  roleForAlias,
  isAgentSection,
  compareBySlot,
} from "../../src/instructions/index.js";
import type {
  AssemblySlot,
  InstructionRole,
  PreamblePart,
} from "../../src/instructions/index.js";

const ALL_ROLES: readonly InstructionRole[] = [
  "identity",
  "rules",
  "duties",
  "framing",
  "fallback",
  "instructions",
];

describe("T016 · the recognized-set DATA is internally consistent (FR-002/FR-012)", () => {
  it("BUILTIN_ALIASES has one entry per generic role — no duplicate role", () => {
    const roles = BUILTIN_ALIASES.map((a) => a.role);
    expect(new Set(roles).size).toBe(roles.length); // injective on role
    expect([...new Set(roles)].sort()).toEqual([...ALL_ROLES].sort());
  });

  it("BUILTIN_ALIASES has no duplicate filename", () => {
    const filenames = BUILTIN_ALIASES.map((a) => a.filename);
    expect(new Set(filenames).size).toBe(filenames.length);
  });

  it("ROLE_SLOT is TOTAL over the closed role family", () => {
    for (const role of ALL_ROLES) {
      expect(ROLE_SLOT[role]).toBeTypeOf("number");
    }
    expect(Object.keys(ROLE_SLOT).sort()).toEqual([...ALL_ROLES].sort());
  });

  it("ROLE_SLOT is INJECTIVE — every role maps to a distinct slot", () => {
    const slots = Object.values(ROLE_SLOT);
    expect(new Set(slots).size).toBe(slots.length);
  });

  it("every assigned slot is a valid AssemblySlot in 1..7, and slot 3 is reserved", () => {
    const validSlots: readonly AssemblySlot[] = [1, 2, 3, 4, 5, 6, 7];
    for (const slot of Object.values(ROLE_SLOT)) {
      expect(validSlots).toContain(slot);
    }
    // slot 3 is reserved for inherited rules — no standalone role may own it
    expect(Object.values(ROLE_SLOT)).not.toContain(3);
  });

  it("the canonical sink is the 'instructions' role at the LAST slot (7)", () => {
    expect(CANONICAL_SINK_ROLE).toBe("instructions");
    expect(ROLE_SLOT[CANONICAL_SINK_ROLE]).toBe(7);
    // the sink is the highest slot of all roles (assembled last among identity inputs, D3)
    expect(Math.max(...Object.values(ROLE_SLOT))).toBe(ROLE_SLOT[CANONICAL_SINK_ROLE]);
  });

  it("the heading set + fenced markers + teaching target are the contract defaults", () => {
    expect(AGENT_SECTION_HEADINGS).toEqual([
      "agent instructions",
      "agent",
      "persona",
      "identity",
      "rules",
      "duties",
    ]);
    // recognized headings are stored lower-cased for the case-insensitive heading match
    for (const h of AGENT_SECTION_HEADINGS) {
      expect(h).toBe(h.toLowerCase());
    }
    expect(AGENT_FENCE_OPEN).toBe("<!-- ever:agent -->");
    expect(AGENT_FENCE_CLOSE).toBe("<!-- /ever:agent -->");
    expect(TEACHING_TARGET).toEqual({
      writesTo: ".ever/instructions.md",
      authoredFilesAreReadOnly: true,
      conflictWinner: "sink",
    });
  });
});

describe("T016 · roleForAlias resolves the recognized set CASE-SENSITIVELY (036 case policy)", () => {
  it("resolves every built-in alias verbatim (canonical capitalization)", () => {
    for (const { role, filename } of BUILTIN_ALIASES) {
      expect(roleForAlias(filename)).toBe(role);
    }
  });

  it("does NOT resolve a lower-cased or mixed-case authored alias (widening is a later opt-in)", () => {
    expect(roleForAlias("soul.md")).toBeUndefined();
    expect(roleForAlias("Soul.md")).toBeUndefined();
    expect(roleForAlias("rules.md")).toBeUndefined();
    expect(roleForAlias("RULES.MD")).toBeUndefined();
    expect(roleForAlias("Duties.md")).toBeUndefined();
    expect(roleForAlias("agents.md")).toBeUndefined();
  });

  it("resolves the sink by its canonical basename inside a located sub-agent dir", () => {
    // a located sink may arrive as `.ever/instructions.md` OR by its bare basename `instructions.md`
    expect(roleForAlias(".ever/instructions.md")).toBe("instructions");
    expect(roleForAlias("instructions.md")).toBe("instructions");
    // …but the basename is still case-sensitive
    expect(roleForAlias("Instructions.md")).toBeUndefined();
  });

  it("returns undefined for an unrecognized file (a code artifact is never an instruction)", () => {
    expect(roleForAlias("README.md")).toBeUndefined();
    expect(roleForAlias("not-an-instruction.ts")).toBeUndefined();
    expect(roleForAlias("")).toBeUndefined();
  });
});

describe("T016 · isAgentSection decides on the recognized signal, not the heading text (FR-004/D5)", () => {
  it("a fenced-marker section is agent-facing regardless of heading", () => {
    expect(isAgentSection({ heading: "Anything At All", routedBy: "fenced-marker" })).toBe(true);
    expect(isAgentSection({ heading: "", routedBy: "fenced-marker" })).toBe(true);
  });

  it("a recognized-heading section is agent-facing", () => {
    expect(isAgentSection({ heading: "Rules", routedBy: "recognized-heading" })).toBe(true);
  });

  it("a default-routed section is NOT agent-facing — even if its heading happens to look agentic", () => {
    expect(isAgentSection({ heading: "rules", routedBy: "default" })).toBe(false);
    expect(isAgentSection({ heading: "Build", routedBy: "default" })).toBe(false);
  });
});

describe("T016 · compareBySlot orders ascending by slot and is stable for ties (FR-008)", () => {
  const part = (slot: AssemblySlot, role: InstructionRole, from: string): PreamblePart =>
    ({ slot, role, from });

  it("sorts contributing parts into the fixed slot order", () => {
    const unordered: PreamblePart[] = [
      part(7, "instructions", ".ever/instructions.md"),
      part(2, "rules", "RULES.md"),
      part(5, "fallback", "AGENTS.md"),
      part(1, "identity", "SOUL.md"),
    ];
    const ordered = [...unordered].sort(compareBySlot).map((p) => p.slot);
    expect(ordered).toEqual([1, 2, 5, 7]);
  });

  it("preserves input order for equal slots (stable comparator → 0 on tie)", () => {
    const a = part(3, "rules", "own/RULES.md");
    const b = part(3, "rules", "parent/RULES.md");
    expect(compareBySlot(a, b)).toBe(0);
    const sorted = [a, b].sort(compareBySlot);
    expect(sorted[0]?.from).toBe("own/RULES.md");
    expect(sorted[1]?.from).toBe("parent/RULES.md");
  });
});
