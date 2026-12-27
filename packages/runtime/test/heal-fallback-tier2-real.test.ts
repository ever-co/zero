/**
 * The REAL Tier-2 exhaustion fallback (029-self-healing-codegen, §9.3 / §8, FR-007) — re-audit #5.
 *
 * Previously the default {@link defaultHealFallback} emitted a `{ kind: "tier-2-template" }` DESCRIPTOR
 * only, and the codegen-artifact fallback path never re-rendered a template (advisory-only). This suite
 * asserts the REAL behavior: on a forced Tier-3 codegen failure the heal loop genuinely DEGRADES to a
 * SERVED Tier-2 render — the fallback runs the constrained template-fill with the (creds-free) offline
 * AgentProvider and attaches a real filled plan, which the generate stage serves at Tier-2.
 *
 * No mocks of the seams: the transpile + §58 gate + sandbox are the real defaults; the only injected
 * behavior is the AgentProvider (an offline-style provider that streams a deterministic plan + fails to
 * repair the malformed Tier-3 source), exactly as a creds-free checkout behaves.
 */

import { describe, it, expect } from "vitest";
import {
  defaultHealFallback,
  createDefaultHealDeps,
  createHealController,
  synthesizeWithHeal,
  runCodegenHeal,
  DEFAULT_FALLBACK_TEMPLATE_ID,
  DEFAULT_HEAL_PROFILE,
  DEFAULT_ESCALATION,
} from "../src/index.js";
import type {
  AgentProvider,
  RenderRequest,
  RenderPlan,
  HealContext,
  Tier3Intent,
  RequestBudgetHandle,
} from "../src/index.js";

// ---------------------------------------------------------------------------
// Fixtures — an offline-style provider + a malformed Tier-3 plan that cannot heal
// ---------------------------------------------------------------------------

/** A real, kit-shaped plan the offline provider streams for the Tier-2 fallback fill. */
const OFFLINE_PLAN: RenderPlan = {
  ir: { type: "Hero", props: { title: "Offline fallback" }, children: [] },
  provenance: [],
  links: [],
};

/**
 * An offline-style AgentProvider. Its `stream` yields a deterministic structured plan (so the Tier-2
 * fallback fill produces a real plan — the creds-free offline behavior); its `generate` returns a plan
 * the regenerate seam will lower to STILL-malformed source, so the Tier-3 heal loop can never repair and
 * exhausts to the fallback.
 */
function offlineAgent(): AgentProvider {
  return {
    // The regenerate seam re-prompts via generate(); return a malformed plan so the retry keeps failing.
    async generate() {
      return { plan: MALFORMED_PLAN.ir, schema: {} } as never;
    },
    // The Tier-2 fallback fill drives stream(); yield a single final structured plan (offline render).
    async *stream() {
      yield { plan: OFFLINE_PLAN } as never;
    },
  } as unknown as AgentProvider;
}

/** A provider whose stream yields NOTHING — the honest-failure edge (no Tier-2 plan can be produced). */
function muteAgent(): AgentProvider {
  return {
    async generate() {
      return { plan: MALFORMED_PLAN.ir, schema: {} } as never;
    },
    async *stream() {
      /* yields nothing → collectAgentStream resolves undefined → the fill cannot coerce a plan */
    },
  } as unknown as AgentProvider;
}

/** A Tier-3 plan whose IR is MALFORMED (empty `type`) → lowering throws → source fails transpile. */
const MALFORMED_PLAN: RenderPlan = {
  ir: { type: "", props: {}, children: [] },
  provenance: [],
  links: [],
};

function fakeRequest(): RenderRequest {
  return {
    route: "/jobs",
    audience: "human-html",
    intent: { route: "/jobs", filters: {} },
    seed: "seed-fallback",
  } as unknown as RenderRequest;
}

function looseBudget(): RequestBudgetHandle {
  return { wouldExceed: () => false, remainingMs: () => 10_000, remainingCost: () => 1 };
}

function ctx(maxAttempts = 2): HealContext {
  return {
    budget: { maxAttempts, requestBudget: looseBudget() },
    policy: DEFAULT_ESCALATION,
    profile: DEFAULT_HEAL_PROFILE,
    seed: "seed-fallback",
    routeId: "/jobs",
  };
}

const INTENT: Tier3Intent = { id: "/jobs" };

// ---------------------------------------------------------------------------
// A · the FallbackSeam itself produces a REAL filled Tier-2 plan
// ---------------------------------------------------------------------------

describe("defaultHealFallback · REAL Tier-2 re-render (not a descriptor)", () => {
  it("with agent+request wired, select() attaches a REAL filled Tier-2 plan", async () => {
    const seam = defaultHealFallback({ agent: offlineAgent(), request: fakeRequest() });
    const fallback = await seam.select(INTENT, "attempts-exhausted");

    expect(fallback.kind).toBe("tier-2-template");
    expect(fallback.templateId).toBe(DEFAULT_FALLBACK_TEMPLATE_ID);
    expect(fallback.reason).toBe("attempts-exhausted");
    // The fallback carries a REAL plan (the offline-rendered Tier-2 fill), not just a {kind} descriptor.
    expect(fallback.plan).toBeDefined();
    expect(fallback.plan?.ir).toEqual(OFFLINE_PLAN.ir);
  });

  it("with NO deps it stays the descriptor-only fallback (back-compat)", async () => {
    const seam = defaultHealFallback();
    const fallback = await seam.select(INTENT, "attempts-exhausted");
    expect(fallback.kind).toBe("tier-2-template");
    expect(fallback.reason).toBe("attempts-exhausted");
    // No re-render deps → no plan attached (the prior behavior is preserved exactly).
    expect(fallback.plan).toBeUndefined();
  });

  it("honest-failure edge: a provider that streams nothing yields the descriptor WITHOUT a fabricated plan", async () => {
    const seam = defaultHealFallback({ agent: muteAgent(), request: fakeRequest() });
    const fallback = await seam.select(INTENT, "attempts-exhausted");
    expect(fallback.kind).toBe("tier-2-template");
    // The fill could not produce a structured plan → no plan rather than an invalid/fabricated render.
    expect(fallback.plan).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// B · end-to-end: a forced Tier-3 codegen failure → a real Tier-2 plan is served
// ---------------------------------------------------------------------------

describe("END-TO-END · forced Tier-3 codegen failure degrades to a SERVED Tier-2 render (FR-007)", () => {
  it("the exhausted heal loop returns a fallback outcome carrying a REAL Tier-2 plan", async () => {
    // The malformed plan lowers to source that GENUINELY fails transpile; the regenerate seam re-prompts
    // the offline provider, which returns a still-malformed plan, so every attempt fails for real. The
    // loop exhausts (N=2) and the default fallback RE-RENDERS Tier-2 with the offline provider.
    const outcome = await runCodegenHeal(offlineAgent(), fakeRequest(), MALFORMED_PLAN, {
      maxAttempts: 2,
    });

    expect(outcome.kind).toBe("fallback");
    if (outcome.kind === "fallback") {
      expect(outcome.fallback.kind).toBe("tier-2-template");
      expect(outcome.attempts).toBe(2);
      // The degrade is REAL: the fallback carries a served Tier-2 plan, not an advisory descriptor.
      expect(outcome.fallback.plan).toBeDefined();
      expect(outcome.fallback.plan?.ir).toEqual(OFFLINE_PLAN.ir);
    }
  });

  it("driven directly through the controller with the default deps, exhaustion serves the Tier-2 plan", async () => {
    // Build the default deps from the offline agent + a malformed first source so the gate/transpile
    // fail every attempt; the wired fallback re-renders Tier-2 with the SAME offline provider.
    const FAILING_SOURCE = "export const Component = `unterminated"; // a real transpile failure
    const deps = createDefaultHealDeps(offlineAgent(), fakeRequest(), FAILING_SOURCE);
    // Keep the source failing on every regenerate so the loop genuinely exhausts.
    deps.regenerate = { async generate() { return FAILING_SOURCE; } };

    const controller = createHealController(deps);
    const outcome = await synthesizeWithHeal(controller, INTENT, ctx(2));

    expect(outcome.kind).toBe("fallback");
    if (outcome.kind === "fallback") {
      expect(outcome.fallback.plan).toBeDefined();
      expect(outcome.fallback.plan?.ir).toEqual(OFFLINE_PLAN.ir);
    }
  });

  it("is DETERMINISTIC: the same exhausted request serves the same Tier-2 plan (Principle 3)", async () => {
    const a = await runCodegenHeal(offlineAgent(), fakeRequest(), MALFORMED_PLAN, { maxAttempts: 2 });
    const b = await runCodegenHeal(offlineAgent(), fakeRequest(), MALFORMED_PLAN, { maxAttempts: 2 });
    expect(a.kind).toBe("fallback");
    expect(b.kind).toBe("fallback");
    if (a.kind === "fallback" && b.kind === "fallback") {
      expect(a.fallback.plan?.ir).toEqual(b.fallback.plan?.ir);
    }
  });
});
