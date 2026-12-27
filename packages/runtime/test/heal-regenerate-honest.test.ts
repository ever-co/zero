/**
 * The HONEST default regenerate seam (029-self-healing-codegen, §9.3 / §75.3). Re-audit #17.
 *
 * Before: the default `bridgeRegenerate` DISCARDED the Agent output and faked the fix by stripping the
 * bad-plan marker from the first source. Now it actually RE-INVOKES the AgentProvider with the EXACT
 * error appended and LOWERS THE PLAN THE AGENT RETURNS into the repaired source — real regeneration.
 *
 * These tests assert that REAL behavior (no marker-strip, no mocked transpile/gate/sandbox):
 *  - the retry CALLS `agent.generate` exactly once and the prompt it receives carries the failure
 *    context (the stage + message of the prior CompileError);
 *  - the repaired source is DERIVED FROM the plan the Agent returned (the offline-style provider's
 *    deterministic valid plan), not a marker-strip of the first source;
 *  - that regenerated source clears the SAME real §58 gate + bounded sandbox;
 *  - when the Agent returns no usable plan (or throws), the seam returns the first source UNCHANGED so
 *    the same real error re-surfaces and the loop falls back — it never fabricates a passing fix.
 */

import { describe, it, expect } from "vitest";
import { makeOutput, type Output } from "@ever-zero/core";
import {
  bridgeRegenerate,
  defaultPolicyGate,
  defaultSandbox,
  compileToCjs,
  BAD_PLAN_MARKER,
} from "../src/index.js";
import type {
  AgentProvider,
  CompileError,
  GenerationParams,
  RenderRequest,
  Tier3Intent,
} from "../src/index.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const INTENT: Tier3Intent = { id: "/jobs" };
const PARAMS: GenerationParams = { temperature: 0.2, model: { id: "base", version: "1" } };

/** The §58 validate CompileError the gate would feed back on the marker reject (the real failure). */
const GATE_FEEDBACK: CompileError = {
  stage: "validate",
  message: `generated source carries the unhealed bad-plan marker ${BAD_PLAN_MARKER}`,
  ruleId: "no-unhealed-marker",
  rejectReason: "banned-pattern",
};

/**
 * The first-pass source the streamed synthesis produced — a source that REALLY fails the gate (it
 * carries the unhealed-marker banned pattern), so the first attempt fails for a genuine §58 reason. The
 * regenerate seam must derive the repaired source from the plan the Agent RETURNS, not strip this.
 */
const FIRST_SOURCE = `export const Component = () => null;\n// ${BAD_PLAN_MARKER}`;

function fakeRequest(): RenderRequest {
  return {
    route: "/jobs",
    audience: "human-html",
    intent: { route: "/jobs", filters: {} },
    seed: 7,
  } as unknown as RenderRequest;
}

/**
 * A recording, offline-style AgentProvider: `generate` returns a DETERMINISTIC, valid plan (no marker)
 * exactly as the offline AgentProvider does — and records every prompt it was called with so a test can
 * assert the seam actually re-invoked it with the failure context.
 */
function recordingAgent(plan: unknown = { type: "Page", props: { healed: true }, children: [] }): {
  agent: AgentProvider;
  calls: unknown[];
} {
  const calls: unknown[] = [];
  const agent = {
    async generate(p: unknown): Promise<Output> {
      calls.push(p);
      return makeOutput({ plan: plan as never, schema: {} as never });
    },
    async *stream() {
      /* unused on the regenerate path */
    },
  } as unknown as AgentProvider;
  return { agent, calls };
}

// ---------------------------------------------------------------------------
// A · the retry CALLS the agent with the failure context
// ---------------------------------------------------------------------------

describe("HONEST regenerate seam · re-invokes the AgentProvider with the failure context (§9.3)", () => {
  it("does NOT call the agent on the first pass (re-uses the streamed source)", async () => {
    const { agent, calls } = recordingAgent();
    const seam = bridgeRegenerate(agent, fakeRequest(), FIRST_SOURCE);

    const first = await seam.generate(INTENT, PARAMS);
    expect(first).toBe(FIRST_SOURCE);
    expect(calls).toHaveLength(0); // no second model call on the first attempt
  });

  it("CALLS agent.generate on a retry and threads the EXACT error (stage + message) into the prompt", async () => {
    const { agent, calls } = recordingAgent();
    const seam = bridgeRegenerate(agent, fakeRequest(), FIRST_SOURCE);

    await seam.generate(INTENT, PARAMS); // pass 1 — primes the seam, no call
    await seam.generate(INTENT, PARAMS, GATE_FEEDBACK); // pass 2 — the real retry

    expect(calls).toHaveLength(1);
    const prompt = calls[0] as { intent?: { filters?: Record<string, unknown> } };
    const healError = prompt.intent?.filters?.["__healError"];
    // the failure context is carried: "<stage>: <message>" PLUS the failing rule id (FR-002, FR-014).
    // (No location/span clause here — the marker reject carries neither — so the line ends at the rule.)
    expect(healError).toBe(
      `${GATE_FEEDBACK.stage}: ${GATE_FEEDBACK.message} {rule ${GATE_FEEDBACK.ruleId}}`,
    );
    expect(String(healError)).toContain(BAD_PLAN_MARKER); // the exact rule that tripped is present
    // the STRUCTURED carrier round-trips the rule id + reject reason so a real adapter can target it.
    const structured = JSON.parse(String(prompt.intent?.filters?.["__healFeedback"]));
    expect(structured.stage).toBe("validate");
    expect(structured.ruleId).toBe("no-unhealed-marker");
    expect(structured.rejectReason).toBe("banned-pattern");
  });
});

// ---------------------------------------------------------------------------
// B · the repaired source is the LOWERED returned plan (not a marker-strip)
// ---------------------------------------------------------------------------

describe("HONEST regenerate seam · derives the repaired source from the plan the Agent RETURNS", () => {
  it("lowers the returned plan to REAL component source (real regeneration), NOT a strip of the first source", async () => {
    const returnedPlan = { type: "Page", props: { healed: true }, children: [] };
    const { agent } = recordingAgent(returnedPlan);
    const seam = bridgeRegenerate(agent, fakeRequest(), FIRST_SOURCE);

    await seam.generate(INTENT, PARAMS);
    const repaired = await seam.generate(INTENT, PARAMS, GATE_FEEDBACK);

    // It is the AGENT's plan lowered to REAL TSX (the jsx-runtime component the seams operate on), NOT
    // a JSON serialization and NOT the first source. The agent's `healed` prop rides as inert carriage.
    expect(repaired).toContain('import { jsx');
    expect(repaired).toContain("export const Component =");
    expect(repaired).toContain('"data-prop-healed": true'); // the agent's plan prop, lowered for real
    expect(repaired).not.toContain(BAD_PLAN_MARKER); // because the AGENT returned a clean plan...
    // ...and NOT because we stripped the marker from the first source: the body is the new plan.
    expect(repaired).not.toContain(FIRST_SOURCE.split("\n")[0]); // first source's body is gone entirely
  });

  it("the regenerated source clears the SAME real §58 gate + bounded sandbox (end-to-end honesty)", async () => {
    const { agent } = recordingAgent({ type: "Page", props: { ok: true }, children: [] });
    const seam = bridgeRegenerate(agent, fakeRequest(), FIRST_SOURCE);

    await seam.generate(INTENT, PARAMS);
    const repaired = await seam.generate(INTENT, PARAMS, GATE_FEEDBACK);

    // transpile → gate → sandbox, all the REAL default seams, no mocks.
    const compiled = compileToCjs(repaired);
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      const gate = await defaultPolicyGate().gate(compiled.code, { name: "strict" });
      expect(gate.ok).toBe(true);
      const load = await defaultSandbox().load(compiled.code);
      expect(load.ok).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// C · no usable plan / a hiccup → first source UNCHANGED (never a fabricated fix)
// ---------------------------------------------------------------------------

describe("HONEST regenerate seam · falls through to the first source rather than faking a fix", () => {
  it("returns the first source UNCHANGED when the Agent yields no recognizable plan", async () => {
    // an Agent that returns a non-plan output (no { type, props } plan node).
    const agent = {
      async generate(): Promise<Output> {
        return { plan: "not-a-plan-node", schema: {} } as unknown as Output;
      },
      async *stream() {},
    } as unknown as AgentProvider;
    const seam = bridgeRegenerate(agent, fakeRequest(), FIRST_SOURCE);

    await seam.generate(INTENT, PARAMS);
    const out = await seam.generate(INTENT, PARAMS, GATE_FEEDBACK);

    // honest: the seam did NOT invent a passing source — the same first source (still marked bad)
    // comes back so the SAME real error re-surfaces and the bounded loop falls back (FR-007).
    expect(out).toBe(FIRST_SOURCE);
    expect(out).toContain(BAD_PLAN_MARKER);
  });

  it("returns the first source UNCHANGED when the Agent generation throws (never throws out of the loop)", async () => {
    const agent = {
      async generate(): Promise<Output> {
        throw new Error("provider unreachable");
      },
      async *stream() {},
    } as unknown as AgentProvider;
    const seam = bridgeRegenerate(agent, fakeRequest(), FIRST_SOURCE);

    await seam.generate(INTENT, PARAMS);
    // the retry must not reject — it resolves to the first source so the loop can converge.
    await expect(seam.generate(INTENT, PARAMS, GATE_FEEDBACK)).resolves.toBe(FIRST_SOURCE);
  });
});
