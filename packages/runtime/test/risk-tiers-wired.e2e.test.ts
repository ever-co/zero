/**
 * risk-tiers WIRED end-to-end (039-risk-tiers; FR-010/FR-011/FR-013, NFR-002).
 * @ever-zero/runtime · packages/runtime/test/risk-tiers-wired.e2e.test.ts
 *
 * The sibling `risk-tiers.e2e.test.ts` exercises the governance seam FUNCTIONS by hand
 * (applyPosture / createAuditor / clearGateAudited / enforceToolScope). THIS suite proves the same
 * posture is now applied through the runtime's REAL agentic-render ENTRY POINT — `runAgenticRender`
 * (the seam a live serve/dev render drives around the resolved AgentProvider). It threads the
 * boot-resolved posture in via the new `governance` argument and asserts:
 *   - §5/FR-013 · critical deny-by-default: an unallowed tool the model calls is DENIED on the real
 *     loop path (the loop degrades, never runs it, never crashes);
 *   - FR-010 · a GovernanceEvent is recorded (allow AND deny) for those real tool clears through the
 *     wired auditor + sink — NOT by a hand call to clearGateAudited;
 *   - FR-011 · least-privilege scope: an out-of-scope tool is never registered/reachable for the loop;
 *   - NFR-002 · fail-closed: a mandated tier (`critical`) with NO sink refuses to render.
 *
 * Creds-free / offline-deterministic: a scripted ModelStepper (no model/network), an in-memory sink,
 * the fixed TIER_POSTURE mapping. Drives the WIRED path, not the raw seam functions.
 */

import { describe, it, expect } from "vitest";
import { TIER_POSTURE } from "@ever-zero/core/governance";
import { runAgenticRender, InMemoryAuditSink, MandatedAuditError } from "../src/index.js";
import type { ModelStepper, ModelStep, ToolSet, ScopedAgent } from "../src/index.js";

/**
 * A scripted stepper that, on the first step, requests every tool named in `wants` (as tool calls),
 * then terminates with a structured Output. It only sees the `activeTools` the loop grants it, so a
 * tool the least-privilege scope stripped is simply absent from `activeTools` (unreachable, FR-011).
 */
function scriptedStepper(wants: readonly string[]): ModelStepper {
  let done = false;
  return {
    async step({ activeTools }): Promise<ModelStep> {
      if (done) return { toolCalls: [], output: { rendered: true } };
      done = true;
      const toolCalls = wants
        .filter((name) => name in activeTools)
        .map((name) => ({ name, input: {} }));
      return { toolCalls };
    },
  };
}

/** A tool that records each time it actually EXECUTES (so we can assert deny → no execution). */
function trackedTool(name: string, ran: string[]): ToolSet[string] {
  return {
    name,
    source: "plugin",
    async execute() {
      ran.push(name);
      return { ok: true };
    },
  } as ToolSet[string];
}

describe("039 · risk-tiers applied through the WIRED runAgenticRender path", () => {
  it("§5/FR-013 critical: an unallowed tool the model calls is DENIED on the real loop + a deny GovernanceEvent is recorded", async () => {
    const sink = new InMemoryAuditSink();
    const ran: string[] = [];
    // The critical posture is deny-by-default: only a capability the wrapped 016 gate EXPLICITLY allows
    // may run; every other access degrades. The contributed gate allows ONLY `docs.read`, so a
    // `deploy.run` call — not explicitly allowed — is denied by the deny-by-default disposition.
    const result = await runAgenticRender({
      prompt: "render",
      stepper: scriptedStepper(["deploy.run"]),
      contributions: {
        tools: { "deploy.run": trackedTool("deploy.run", ran) },
        gate: {
          async check(access) {
            return access.kind === "tool" && access.tool === "docs.read"
              ? { allow: true }
              : { allow: false, reason: "not-listed" };
          },
        },
      },
      governance: { posture: TIER_POSTURE.critical, auditSink: sink },
    });

    // The loop ran (tools were present) but the unallowed tool was DENIED — it never executed.
    expect(result).toBeDefined();
    expect(ran).toEqual([]); // degraded, never ran the denied capability (FR-013)
    expect(result!.gateDenials).toBeGreaterThanOrEqual(1);

    // FR-010: a deny GovernanceEvent was recorded through the WIRED auditor on the real path.
    const denyEvents = sink.events.filter((e) => e.decision === "deny");
    expect(denyEvents.length).toBeGreaterThanOrEqual(1);
    const ev = denyEvents[0]!;
    expect(ev.actor).toBeTruthy();
    expect(ev.reason).toBeTruthy();
    expect(ev.at).toBeTruthy();
    expect(ev.capability).toEqual({ kind: "tool", tool: "deploy.run" });
  });

  it("§6/FR-010 high: an explicitly-allowed tool executes AND an allow GovernanceEvent is recorded on the real loop", async () => {
    const sink = new InMemoryAuditSink();
    const ran: string[] = [];
    // A gate that explicitly allows `docs.read`. At `high` (ask disposition) the wrapped decision passes
    // through verbatim, so the allowed tool clears and runs — and the allow is audited.
    const result = await runAgenticRender({
      prompt: "render",
      stepper: scriptedStepper(["docs.read"]),
      contributions: {
        tools: { "docs.read": trackedTool("docs.read", ran) },
        gate: {
          async check(access) {
            return access.kind === "tool" && access.tool === "docs.read"
              ? { allow: true }
              : { allow: false, reason: "not-listed" };
          },
        },
      },
      governance: { posture: TIER_POSTURE.high, auditSink: sink },
    });

    expect(result).toBeDefined();
    expect(ran).toEqual(["docs.read"]); // allowed tool actually executed
    const allowEvents = sink.events.filter((e) => e.decision === "allow");
    expect(allowEvents.length).toBeGreaterThanOrEqual(1);
    expect(allowEvents[0]!.capability).toEqual({ kind: "tool", tool: "docs.read" });
  });

  it("§7/FR-011 high: an out-of-scope tool is never reachable for the loop (least-privilege scope bites on the wired path)", async () => {
    const sink = new InMemoryAuditSink();
    const ran: string[] = [];
    // The agent declares ONLY `docs.read`; `deploy.run` is out of scope. Even though the model tries to
    // call BOTH, the scoped-out tool is never registered in `activeTools`, so it is unreachable (FR-011)
    // — no execution AND no gate clear/event for it.
    const scoped: ScopedAgent = { tools: ["docs.read"] };
    const result = await runAgenticRender({
      prompt: "render",
      stepper: scriptedStepper(["docs.read", "deploy.run"]),
      contributions: {
        tools: {
          "docs.read": trackedTool("docs.read", ran),
          "deploy.run": trackedTool("deploy.run", ran),
        },
        gate: { async check() { return { allow: true }; } }, // allow-all so only SCOPE gates reachability
      },
      governance: { posture: TIER_POSTURE.high, auditSink: sink, scopedAgent: scoped },
    });

    expect(result).toBeDefined();
    expect(ran).toEqual(["docs.read"]); // ONLY the in-scope tool ran; deploy.run was never reachable
    // No governance event ever names the out-of-scope tool — it was stripped before the loop saw it.
    expect(sink.events.some((e) => e.capability.kind === "tool" && e.capability.tool === "deploy.run")).toBe(false);
  });

  it("NFR-002 fail-closed: a mandated tier (critical) with NO audit sink refuses to render", async () => {
    await expect(
      runAgenticRender({
        prompt: "render",
        stepper: scriptedStepper(["deploy.run"]),
        contributions: { tools: { "deploy.run": trackedTool("deploy.run", []) } },
        governance: { posture: TIER_POSTURE.critical }, // no auditSink on a mandated tier
      }),
    ).rejects.toBeInstanceOf(MandatedAuditError);
  });

  it("additive: with NO governance argument the loop is un-governed (existing behavior preserved)", async () => {
    const ran: string[] = [];
    const result = await runAgenticRender({
      prompt: "render",
      stepper: scriptedStepper(["deploy.run"]),
      contributions: { tools: { "deploy.run": trackedTool("deploy.run", ran) } },
      // no `governance` ⇒ allow-all dev loop, no auditing, no scope filter.
    });
    expect(result).toBeDefined();
    expect(ran).toEqual(["deploy.run"]); // ran freely — no posture applied
  });
});
