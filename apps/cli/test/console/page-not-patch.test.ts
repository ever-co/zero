/**
 * "Review the page, not the patch" guard: every console primitive lands a DATA edit (content /
 * `.ever/` guidance / journal) and re-renders; the code-shaped-write rejection still fires — a
 * primitive can never write a `.tsx` into the repo (T053, FR-028, Principle 1/2).
 */

import { describe, expect, it } from "vitest";
import { isCodeShaped } from "../../src/console/permission.js";
import { FiveModeGate } from "../../src/console/permission/modes.js";
import { buildPlanProposal } from "../../src/console/permission/plan-mode.js";
import type { RepoEdit } from "../../src/console/contracts.js";

describe("page-not-patch / data-not-code guard (FR-028, Principle 1)", () => {
  it("a data edit (content/guidance/journal) is NOT code-shaped", () => {
    expect(isCodeShaped("content/home.md")).toBe(false);
    expect(isCodeShaped(".ever/instructions.md")).toBe(false);
    expect(isCodeShaped(".ever/journal/0001-fact.json")).toBe(false);
  });

  it("a .tsx write is code-shaped and rejected in EVERY mode (Principle 1 overrides mode)", () => {
    const gate = new FiveModeGate();
    const code: RepoEdit = { path: "app/Page.tsx", target: "content", diff: "+ code" };
    for (const mode of ["plan", "read-only", "accept-edits", "prompt", "bypass"] as const) {
      expect(gate.evaluate({ mode, edit: code, allowRules: [] })).toBe("deny");
    }
  });

  it("a plan proposal can never carry a code-shaped edit (assertNotCode fires)", () => {
    const code: RepoEdit = { path: "src/x.ts", target: "content", diff: "+ code" };
    expect(() => buildPlanProposal({ objective: "x", edits: [code], previewUrl: "https://x" })).toThrow(
      /code-shaped/i,
    );
  });

  it("the gate throws assertNotCode for a code-shaped edit (a memory/sub-agent edit cannot be code)", () => {
    const gate = new FiveModeGate();
    expect(() => gate.assertNotCode({ path: "lib/util.js", target: "guidance", diff: "" })).toThrow(
      /code-shaped/i,
    );
  });
});
