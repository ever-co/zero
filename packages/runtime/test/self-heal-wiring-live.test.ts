/**
 * The LIVE-PATH wiring of the Tier-3 self-heal loop (029-self-healing-codegen, §9.3). These tests
 * drive the SHIPPED seams the runtime actually reaches on a Tier-3 miss — `createDefaultHealDeps`'s
 * regenerate bridge and `runCodegenHeal` (the bridge `createRuntime` binds into the generate stage) —
 * NOT a fresh unit of an already-tested module. They close three completeness gaps where the mechanism
 * existed but was unwired on the default deployment:
 *
 *  - FR-002 (exact-error feedback) — the RE-PROMPT the model receives carries the diagnostic MESSAGE,
 *    the LOCATION (line:col) AND the offending SOURCE SPAN, not just `stage: message`. Proven by a
 *    capturing AgentProvider that records the request `bridgeRegenerate` re-invokes it with.
 *  - FR-005a (opt-in stronger-model final attempt) — the declarative `synthesis.escalation` config
 *    threaded through `runCodegenHeal` (an operator's `heal.escalation`) reaches the live loop, so the
 *    FINAL attempt escalates to the configured stronger model. Previously the runtime dropped the config
 *    and always ran the hardcoded DEFAULT_ESCALATION.
 *  - FR-012 (observable heal event per attempt + per fallback) — an `emit` sink threaded through
 *    `runCodegenHeal` receives an event per attempt and the terminal outcome, so heal-rate + fallback-
 *    rate are measurable. Previously the live path defaulted the loop's `emit` to a no-op.
 *
 * Creds-free: the AgentProvider is an in-process fake; the transpile/gate/sandbox seams are the REAL
 * defaults except where a test overrides ONE seam to force a deterministic failure edge.
 */

import { describe, it, expect } from "vitest";
import {
  createDefaultHealDeps,
  createHealController,
  synthesizeWithHeal,
  runCodegenHeal,
  resolveEscalationPolicy,
  defaultTranspile,
  transpileError,
  validateError,
  DEFAULT_ESCALATION,
  DEFAULT_HEAL_PROFILE,
} from "../src/index.js";
import type {
  AgentProvider,
  CompileError,
  HealContext,
  HealEvent,
  ModelRef,
  PolicyGateSeam,
  RenderPlan,
  RenderRequest,
  RequestBudgetHandle,
  Tier3Intent,
  TranspileSeam,
} from "../src/index.js";

const INTENT: Tier3Intent = { id: "/jobs" };
const BASE: ModelRef = { id: "base", version: "1" };
const STRONG: ModelRef = { id: "strong", version: "2" };

/** A good React/TSX component the codegen path might emit (first-pass source for the deps tests). */
const GOOD_TSX = `import { jsx } from "react/jsx-runtime";
export const Component = () => jsx("h1", { children: "ok" });`;

/** A well-formed plan whose IR lowers to a compilable component (first-passes on the real seams). */
function goodPlan(): RenderPlan {
  return { ir: { type: "Page", props: {} }, provenance: [], links: [] } as unknown as RenderPlan;
}

function request(): RenderRequest {
  return {
    route: "/jobs",
    audience: "human-html",
    intent: { route: "/jobs", filters: {} },
    seed: "seed-1",
  } as unknown as RenderRequest;
}

function looseBudget(): RequestBudgetHandle {
  return { wouldExceed: () => false, remainingMs: () => 10_000, remainingCost: () => 1 };
}

function ctx(maxAttempts = 3): HealContext {
  return {
    budget: { maxAttempts, requestBudget: looseBudget() },
    policy: DEFAULT_ESCALATION,
    profile: DEFAULT_HEAL_PROFILE,
    seed: "seed-1",
    routeId: "/jobs",
  };
}

/**
 * An AgentProvider that RECORDS every request it is asked to `generate` for, and returns a valid,
 * lowerable plan so the retry's regenerated source clears the real seams. The recorded requests are
 * how a test inspects what the re-prompt actually carried (FR-002).
 */
function capturingAgent(): { agent: AgentProvider; requests: RenderRequest[] } {
  const requests: RenderRequest[] = [];
  const agent = {
    async generate(req: unknown) {
      requests.push(req as RenderRequest);
      return { plan: { type: "Page", props: {} }, schema: {} } as never;
    },
    async *stream() {
      /* not used by the default regenerate seam */
    },
  } as unknown as AgentProvider;
  return { agent, requests };
}

// ---------------------------------------------------------------------------
// FR-002 · the re-prompt carries message + LOCATION + offending SPAN (not just stage+message)
// ---------------------------------------------------------------------------

describe("FR-002 · the re-prompt feedback carries location + offending span on the live regenerate bridge", () => {
  /**
   * A transpile seam that FAILS the first attempt with a rich, located diagnostic (message + location
   * + span, the shape `transpileError` produces) and passes every later attempt. This forces the REAL
   * `bridgeRegenerate` to re-prompt with that exact error — the code under test.
   */
  function failFirstWithSpan(err: CompileError): TranspileSeam {
    const real = defaultTranspile();
    let n = 0;
    return {
      async transpile(js: string) {
        n += 1;
        if (n === 1) return { ok: false, error: err };
        // Later attempts run the REAL transpile so the regenerated source is genuine CJS the sandbox
        // loads — the heal completes for real, isolating this test's edge to the first-pass diagnostic.
        return real.transpile(js);
      },
    };
  }

  it("threads the exact location AND span into the re-prompt request the model sees (§9.3, FR-002)", async () => {
    const { agent, requests } = capturingAgent();
    const err = transpileError(
      "Unexpected token, expected `}`",
      { line: 12, column: 5 },
      { start: { line: 12, column: 5 }, end: { line: 12, column: 20 } },
    );
    const deps = createDefaultHealDeps(agent, request(), GOOD_TSX, {
      transpile: failFirstWithSpan(err),
    });
    const outcome = await synthesizeWithHeal(createHealController(deps), INTENT, ctx());

    // the loop healed on the retry (the regenerated source cleared the passing transpile) ...
    expect(outcome.kind).toBe("healed");
    // ... and the model was re-invoked exactly once (the retry) with the enriched feedback.
    expect(requests.length).toBe(1);
    const filters = requests[0]!.intent.filters as Record<string, string>;

    // the human-readable line names the stage, message, LOCATION and SPAN — not a generic "it failed".
    expect(filters.__healError).toContain("transpile:");
    expect(filters.__healError).toContain("Unexpected token");
    expect(filters.__healError).toContain("12:5"); // the location
    expect(filters.__healError).toContain("span 12:5–12:20"); // the offending span

    // the structured carrier round-trips the span verbatim so a real adapter can point the model at it.
    const structured = JSON.parse(filters.__healFeedback!);
    expect(structured.stage).toBe("transpile");
    expect(structured.location).toEqual({ line: 12, column: 5 });
    expect(structured.span).toEqual({
      start: { line: 12, column: 5 },
      end: { line: 12, column: 20 },
    });
  });

  it("a validate reject re-prompts with the failing rule id + reject reason (FR-014)", async () => {
    const { agent, requests } = capturingAgent();
    // a §58 validate reject carrying a ruleId — the gate fails attempt 1, passes the retry.
    let n = 0;
    const gate: PolicyGateSeam = {
      async gate() {
        n += 1;
        if (n === 1) {
          return {
            ok: false,
            error: validateError({
              message: "banned pattern eval() is not allowed",
              ruleId: "no-eval",
              rejectReason: "banned-pattern",
            }),
          };
        }
        return { ok: true };
      },
    };
    const deps = createDefaultHealDeps(agent, request(), GOOD_TSX, { policyGate: gate });
    const outcome = await synthesizeWithHeal(createHealController(deps), INTENT, ctx());
    expect(outcome.kind).toBe("healed");
    const structured = JSON.parse(
      (requests[0]!.intent.filters as Record<string, string>).__healFeedback!,
    );
    expect(structured.ruleId).toBe("no-eval");
    expect(structured.rejectReason).toBe("banned-pattern");
  });

  it("an error with NO span still re-prompts on the message alone (the FR-016 degenerate edge)", async () => {
    const { agent, requests } = capturingAgent();
    const err = transpileError("SyntaxError: unterminated string literal"); // no location, no span
    const real = defaultTranspile();
    let n = 0;
    const transpile: TranspileSeam = {
      async transpile(js: string) {
        n += 1;
        return n === 1 ? { ok: false, error: err } : real.transpile(js);
      },
    };
    const deps = createDefaultHealDeps(agent, request(), GOOD_TSX, { transpile });
    const outcome = await synthesizeWithHeal(createHealController(deps), INTENT, ctx());
    expect(outcome.kind).toBe("healed");
    const filters = requests[0]!.intent.filters as Record<string, string>;
    expect(filters.__healError).toContain("unterminated string literal");
    // no location/span clauses appended when the diagnostic had none.
    expect(filters.__healError).not.toContain("span ");
    const structured = JSON.parse(filters.__healFeedback!);
    expect(structured.location).toBeUndefined();
    expect(structured.span).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// FR-005a · the operator escalation config reaches the live runCodegenHeal loop
// ---------------------------------------------------------------------------

describe("FR-005a · operator escalation config threads through runCodegenHeal to the live loop", () => {
  /** A gate that fails the first N-1 attempts, then passes — so the FINAL attempt is what heals. */
  function failUntilFinal(maxAttempts: number): PolicyGateSeam {
    let n = 0;
    return {
      async gate() {
        n += 1;
        if (n < maxAttempts) {
          return {
            ok: false,
            error: validateError({
              message: "policy reject on attempt " + n,
              ruleId: "no-eval",
              rejectReason: "banned-pattern",
            }),
          };
        }
        return { ok: true };
      },
    };
  }

  it("resolveEscalationPolicy maps the declarative config onto the loop policy (precedence)", () => {
    // default: neither knob supplied → the reproducible default (temp-only, no bump).
    expect(resolveEscalationPolicy({})).toEqual(DEFAULT_ESCALATION);
    // the declarative config a deployment threads → the bump is enabled + targets the model.
    const fromConfig = resolveEscalationPolicy({
      escalation: { modelBumpOnLastAttempt: true, strongerModel: STRONG },
    });
    expect(fromConfig.modelBumpEnabled).toBe(true);
    expect(fromConfig.finalAttemptModel).toEqual(STRONG);
    // an explicit policy wins over the declarative config.
    const explicit = resolveEscalationPolicy({
      policy: { baseTemperature: 0.9, temperatureStep: 0, modelBumpEnabled: false },
      escalation: { modelBumpOnLastAttempt: true, strongerModel: STRONG },
    });
    expect(explicit.baseTemperature).toBe(0.9);
    expect(explicit.modelBumpEnabled).toBe(false);
  });

  it("the FINAL attempt heals under the ESCALATED model when heal.escalation opts in (end-to-end)", async () => {
    // Drive the SHIPPED bridge runtime.ts binds: runCodegenHeal with the operator's escalation config.
    // The escalation event is observable via the emitted HealEvents (modelBumped on the final attempt).
    const events: HealEvent[] = [];
    const { agent } = capturingAgent();
    const outcome = await runCodegenHeal(agent, request(), goodPlan(), {
      maxAttempts: 3,
      // fail attempts 1+2, heal on attempt 3 (the FINAL one — the escalated attempt).
      policyGate: failUntilFinal(3),
      escalation: { modelBumpOnLastAttempt: true, strongerModel: STRONG },
      emit: (e) => events.push(e),
    });

    expect(outcome.kind).toBe("healed");
    if (outcome.kind === "healed") expect(outcome.attempts).toBe(3);

    // the FINAL attempt's event records the model bump (proving the escalation policy reached the loop);
    // earlier attempts did not bump. The bump flag is derived from the policy the loop actually ran.
    const attemptEvents = events.filter((e) => e.kind === "attempt");
    const bumped = attemptEvents.filter((e) => e.escalation?.modelBumped === true);
    expect(bumped.length).toBe(1);
    expect(bumped[0]!.attemptIndex).toBe(3);
    // the earlier attempts escalated temperature only (no model bump) — the reproducible legs.
    expect(attemptEvents.some((e) => e.attemptIndex === 1 && e.escalation?.modelBumped === false)).toBe(true);
  });

  it("WITHOUT the config the loop stays on the default policy — no model bump ever (unchanged default)", async () => {
    const events: HealEvent[] = [];
    const { agent } = capturingAgent();
    const outcome = await runCodegenHeal(agent, request(), goodPlan(), {
      maxAttempts: 3,
      policyGate: failUntilFinal(3),
      emit: (e) => events.push(e),
      // NO escalation config — must reproduce today's deterministic behavior.
    });
    expect(outcome.kind).toBe("healed");
    const anyBump = events.some((e) => e.escalation?.modelBumped === true);
    expect(anyBump).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// FR-012 · heal events per attempt + per fallback reach the wired emit sink on the live path
// ---------------------------------------------------------------------------

describe("FR-012 · runCodegenHeal emits an event per attempt + the terminal outcome to a wired sink", () => {
  /** A gate that ALWAYS rejects → the loop exhausts N and falls back (the fallback-event path). */
  const alwaysReject: PolicyGateSeam = {
    async gate() {
      return {
        ok: false,
        error: validateError({
          message: "irrecoverable policy reject",
          ruleId: "no-eval",
          rejectReason: "banned-pattern",
        }),
      };
    },
  };

  it("emits attempt events + a terminal fallback event when the loop exhausts N (measurable, FR-012)", async () => {
    const events: HealEvent[] = [];
    const { agent } = capturingAgent();
    const outcome = await runCodegenHeal(agent, request(), goodPlan(), {
      maxAttempts: 2,
      policyGate: alwaysReject,
      emit: (e) => events.push(e),
    });

    expect(outcome.kind).toBe("fallback");
    // per-attempt observability: an attempt event for each failing attempt, carrying the failing stage.
    const attempts = events.filter((e) => e.kind === "attempt");
    expect(attempts.length).toBe(2);
    expect(attempts.every((e) => e.stage === "validate")).toBe(true);
    expect(attempts.every((e) => e.errorClass === "validate:banned-pattern")).toBe(true);
    // the terminal fallback event so fallback-rate is derivable (healed / (healed + fallback)).
    const fallback = events.find((e) => e.kind === "fallback");
    expect(fallback).toBeDefined();
    expect(fallback!.outcome).toBe("fallback");
    expect(fallback!.routeId).toBe("/jobs");
  });

  it("emits a terminal first-pass event when a good plan clears attempt 1 (no discarded events)", async () => {
    const events: HealEvent[] = [];
    const { agent } = capturingAgent();
    const outcome = await runCodegenHeal(agent, request(), goodPlan(), {
      emit: (e) => events.push(e),
    });
    expect(outcome.kind).toBe("first-pass");
    const terminal = events.find((e) => e.kind === "first-pass");
    expect(terminal).toBeDefined();
    expect(terminal!.outcome).toBe("first-pass");
  });

  it("a healed run emits both the failing-attempt events and the terminal healed event", async () => {
    let n = 0;
    const failFirst: PolicyGateSeam = {
      async gate() {
        n += 1;
        return n === 1
          ? {
              ok: false,
              error: validateError({
                message: "reject once",
                ruleId: "no-eval",
                rejectReason: "banned-pattern",
              }),
            }
          : { ok: true };
      },
    };
    const events: HealEvent[] = [];
    const { agent } = capturingAgent();
    const outcome = await runCodegenHeal(agent, request(), goodPlan(), {
      maxAttempts: 3,
      policyGate: failFirst,
      emit: (e) => events.push(e),
    });
    expect(outcome.kind).toBe("healed");
    // a failing attempt event (stage recorded) + the terminal healed event both reach the sink.
    expect(events.some((e) => e.kind === "attempt" && e.stage === "validate")).toBe(true);
    expect(events.some((e) => e.kind === "healed" && e.outcome === "healed")).toBe(true);
  });
});
