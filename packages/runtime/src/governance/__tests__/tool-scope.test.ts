/**
 * T015 (039-risk-tiers) — least-privilege tool scope at high/critical (Acceptance #5, FR-011,
 * NFR-003). At `high`/`critical` an agent receives ONLY its declared `tools` set: a tool outside the
 * set is unreachable, and the scope grants nothing it does not list nor bypasses the active
 * mode/gate. At `low`/`standard` (not enforced) the existing behavior is unchanged.
 *
 * Consumes the REAL scope helper semantics (`agentMayUse(def, tool)` from the CLI registry,
 * registry.ts:177) mirrored locally as a runtime-side `ScopedAgent` shape + the `isToolInScope`
 * additive alias.
 *
 * TDD: written to FAIL before `tool-scope.ts` exists.
 */

import { describe, it, expect } from "vitest";
import { TIER_POSTURE } from "@ever-zero/core/governance";
import { enforceToolScope, isToolInScope, agentMayUse } from "../tool-scope.js";

const agent = { name: "writer", tools: ["read", "write"] as const };

describe("tool-scope — least-privilege at high/critical", () => {
  it("isToolInScope / agentMayUse: a listed tool is in scope, an unlisted tool is not", () => {
    expect(isToolInScope(agent, "read")).toBe(true);
    expect(isToolInScope(agent, "exec")).toBe(false);
    // agentMayUse is the additive alias of the real registry helper name.
    expect(agentMayUse(agent, "write")).toBe(true);
    expect(agentMayUse(agent, "exec")).toBe(false);
  });

  it("high: enforcement returns ONLY the declared tools (unlisted ones are unreachable)", () => {
    const scoped = enforceToolScope(TIER_POSTURE.high, agent, ["read", "write", "exec", "deploy"]);
    expect(scoped).toEqual(["read", "write"]);
    expect(scoped).not.toContain("exec");
  });

  it("critical: enforcement returns ONLY the declared tools", () => {
    const scoped = enforceToolScope(TIER_POSTURE.critical, agent, ["read", "write", "exec"]);
    expect(scoped).toEqual(["read", "write"]);
  });

  it("low/standard: NOT enforced — the requested set is returned unchanged", () => {
    const requested = ["read", "write", "exec"];
    expect(enforceToolScope(TIER_POSTURE.low, agent, requested)).toEqual(requested);
    expect(enforceToolScope(TIER_POSTURE.standard, agent, requested)).toEqual(requested);
  });

  it("the scope grants nothing the agent does not list (no widening)", () => {
    const scoped = enforceToolScope(TIER_POSTURE.high, agent, ["deploy"]);
    expect(scoped).toEqual([]);
  });
});
