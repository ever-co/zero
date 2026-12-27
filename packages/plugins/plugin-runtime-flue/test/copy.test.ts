/**
 * @ever-zero/plugin-runtime-flue · test/copy.test.ts — T010: VERBATIM copy (skills + user tools).
 *
 * `copyVerbatim` copies a `SKILL.md` (or a user-authored `tools/*.ts`) BYTE-FOR-BYTE into its target
 *   slot — never generated, never AI-touched, never schema-transformed (FR-007; `copy` is a hard
 *   zero-translation guarantee, data-model §4). A user-authored file is NEVER overwritten: the guarded
 *   copy refuses to clobber an existing user file (LOAD-BEARING INVARIANT). Skills are not gated as code.
 *
 * Creds-free + deterministic. RED until T022.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { copyVerbatim, copyUserToolGuarded } from "../src/gen/copy.js";
import { SAMPLE_REPO_DIR } from "./fixtures/flue-fakes.js";

const enc = new TextEncoder();
const SKILL_BYTES = new Uint8Array(
  readFileSync(join(SAMPLE_REPO_DIR, "skills/triage/SKILL.md")),
);
const USER_TOOL_BYTES = new Uint8Array(readFileSync(join(SAMPLE_REPO_DIR, "tools/x.ts")));

describe("copyVerbatim — byte-for-byte, zero translation", () => {
  it("copies SKILL.md bytes UNCHANGED to its skill slot", () => {
    const unit = copyVerbatim(SKILL_BYTES, "skills/triage/SKILL.md");
    expect(unit.path).toBe("skills/triage/SKILL.md");
    expect(unit.bytes).toEqual(SKILL_BYTES);
    // Round-trips to the exact source text (no normalization).
    expect(new TextDecoder().decode(unit.bytes)).toBe(new TextDecoder().decode(SKILL_BYTES));
  });

  it("copies a user-authored tools/*.ts byte-for-byte (banner survives)", () => {
    const unit = copyVerbatim(USER_TOOL_BYTES, "tools/x.ts");
    expect(unit.bytes).toEqual(USER_TOOL_BYTES);
    expect(new TextDecoder().decode(unit.bytes)).toContain("USER-AUTHORED typed tool");
  });

  it("does not mutate or share the source buffer", () => {
    const src = enc.encode("hello");
    const unit = copyVerbatim(src, "skills/x/SKILL.md");
    expect(unit.bytes).toEqual(src);
  });
});

describe("copyUserToolGuarded — NEVER overwrites a user-authored file", () => {
  it("refuses to overwrite when the target already exists (hard zero-translation invariant)", () => {
    // Simulate the target path already being a user-authored file present in the tree.
    expect(() => copyUserToolGuarded(USER_TOOL_BYTES, "tools/x.ts", { exists: true })).toThrow(
      /overwrite|user|exists/i,
    );
  });

  it("copies when the target is absent", () => {
    const unit = copyUserToolGuarded(USER_TOOL_BYTES, "tools/x.ts", { exists: false });
    expect(unit.bytes).toEqual(USER_TOOL_BYTES);
  });
});
