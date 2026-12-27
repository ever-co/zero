/**
 * `PermissionMode` now has FIVE members including `plan`; entering plan produces a PlanProposal
 * { dataDiff, previewRender:{url}, applied:false } and applies NOTHING — a preview LINK, never an
 * iframe (T015, FR-014/-015).
 */

import { describe, expect, it } from "vitest";
import { PERMISSION_MODES, FiveModeGate, isPermissionMode } from "../../src/console/permission/modes.js";
import { buildPlanProposal } from "../../src/console/permission/plan-mode.js";
import type { RepoEdit } from "../../src/console/contracts.js";

describe("five-mode permission model + plan mode (FR-014/-015)", () => {
  it("PermissionMode has FIVE members including `plan`", () => {
    expect(PERMISSION_MODES).toHaveLength(5);
    expect(PERMISSION_MODES).toContain("plan");
    expect(isPermissionMode("plan")).toBe(true);
  });

  it("plan mode applies NOTHING and surfaces a preview LINK (never an iframe)", () => {
    const edits: RepoEdit[] = [{ path: "content/home.md", target: "content", diff: "+ hi" }];
    const proposal = buildPlanProposal({ objective: "freshen homepage", edits, previewUrl: "https://preview.zero.ever.co/x" });
    expect(proposal.applied).toBe(false);
    expect(proposal.previewRender.url).toMatch(/^https?:\/\//);
    expect(proposal).not.toHaveProperty("iframe");
    expect(proposal.dataDiff).toBe(edits);
  });

  it("plan mode rejects a code-shaped edit before it is ever proposed (Principle 1)", () => {
    const edits: RepoEdit[] = [{ path: "src/Page.tsx", target: "content", diff: "+ code" }];
    expect(() => buildPlanProposal({ objective: "x", edits, previewUrl: "https://x" })).toThrow(/code-shaped/i);
  });

  it("the five-mode gate denies every write in plan mode (it proposes, never applies)", () => {
    const gate = new FiveModeGate();
    const edit: RepoEdit = { path: "content/home.md", target: "content", diff: "+ hi" };
    expect(gate.evaluate({ mode: "plan", edit, allowRules: [] })).toBe("deny");
  });

  it("the four original modes keep their behavior (accept-edits allows a data edit)", () => {
    const gate = new FiveModeGate();
    const edit: RepoEdit = { path: "content/home.md", target: "content", diff: "+ hi" };
    expect(gate.evaluate({ mode: "accept-edits", edit, allowRules: [] })).toBe("allow");
    expect(gate.evaluate({ mode: "read-only", edit, allowRules: [] })).toBe("deny");
  });

  it("plan is a DISTINCT first-class fifth mode, not a transient state", () => {
    // RESOLVED: plan is one of the five PEER PermissionMode values the gate switches on (a real mode),
    // never a transient flag layered over another mode. The decision is mode-driven: the SAME edit is
    // DENIED in `plan` yet ALLOWED in `accept-edits`, which is only possible if `plan` is its own mode.
    expect(PERMISSION_MODES).toContain("plan");
    expect(new Set(PERMISSION_MODES).size).toBe(5);
    const gate = new FiveModeGate();
    const edit: RepoEdit = { path: "content/home.md", target: "content", diff: "+ hi" };
    expect(gate.evaluate({ mode: "plan", edit, allowRules: [] })).toBe("deny");
    expect(gate.evaluate({ mode: "accept-edits", edit, allowRules: [] })).toBe("allow");
  });
});
