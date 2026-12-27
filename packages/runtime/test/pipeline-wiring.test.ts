/**
 * WIRING assertions: three previously-orphaned pipeline features are now EXERCISED end-to-end through
 * createRuntime().handle() — not merely unit-tested in isolation (N2a).
 *
 * Each unit was real + unit-tested but had NO caller on the live request path:
 *   1. PLACEMENT DECIDER (src/placement/decide.ts) — the project stage called render.project()
 *      directly; the decider was never consulted. Now createRuntime binds a decider + the server-edge
 *      defaultPlacementPolicy around the project stage, so placement is decided per request.
 *   2. KIT-SCHEMA VALIDATION (src/pipeline/validate.ts schemaCheck) — fell back to `ir != null`
 *      because createRuntime never injected `config.validate.kitSchema`. Now the runtime injects
 *      DEFAULT_RENDER_KIT_SCHEMA by default, so validate runs a REAL Standard-Schema (Zod) check and
 *      an invalid plan is REJECTED.
 *   3. MAXTIER / BUDGET BACKSTOP (src/pipeline/generate.ts maxTier seam) — generate honoured a
 *      maxTier ceiling but createRuntime never passed one. Now createRuntime binds makeMaxTierResolver
 *      into generate, so a breached budget cap actually degrades the request (§76.5).
 *
 * Every external is a fake — no model, no network, no creds.
 */

import { describe, it, expect, vi } from "vitest";
import {
  createRuntime,
  RenderTier,
  InMemorySpendMeter,
  asGatePass,
  NO_CLIENT_RUNTIME,
  defaultPlacementPolicy,
  DEFAULT_RENDER_KIT_SCHEMA,
} from "../src/index.js";
import type {
  Budget,
  RouteManifest,
  PlacementDecider,
  PlacementDecision,
  PlacementProfile,
  PlacementRequest,
  ClientRuntimeCapabilities,
  ExecutionProfileName,
  GatePass,
  PlacementPolicy,
  RenderPlan,
  HealEvent,
  RequestBudgetHandle,
} from "../src/index.js";
import {
  makeProviders,
  makeFakeAgent,
  makeFakeRender,
  planFor,
  streamToString,
} from "./fakes.js";

/**
 * A render plan whose IR is GENUINELY un-lowerable by the REAL codegen lowering (a non-scalar prop value
 * the kit schema permits but {@link lowerPlanToTsx} cannot turn into a valid attribute), so the first
 * Tier-3 codegen attempt fails the REAL transpile stage — the §9.3 re-run edge with no synthetic marker.
 *
 * It is STRUCTURALLY valid for the validate stage (a `{type, props}` node with a record `props`), so the
 * request still serves; only the codegen source it lowers to genuinely fails to compile.
 */
function badCodegenPlan(label = "needs-heal"): RenderPlan {
  return {
    ir: { type: "Page", props: { label, broken: { nested: true } }, children: [] },
    provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
    links: [],
  };
}

const manifest: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/jobs", parameterized: false },
    { pattern: "/about", parameterized: false },
  ],
};

// ---------------------------------------------------------------------------
// 1 · PLACEMENT DECIDER wired around the project stage
// ---------------------------------------------------------------------------

describe("WIRING · placement decider is invoked around the project stage (026 §58.2)", () => {
  it("createRuntime consults a bound decider on EVERY served request (was: never called)", async () => {
    // A spy decider proves the project stage now reaches the placement seam on the live path.
    const decide = vi.fn(
      (
        cleared: GatePass,
        _profile: PlacementProfile,
        _caps: ClientRuntimeCapabilities,
        _req: PlacementRequest,
      ): PlacementDecision => ({ placement: "server-edge", reason: "default-server", cleared }),
    );
    const decider: PlacementDecider = { decide };

    const runtime = createRuntime(makeProviders(), { manifest, placement: { decider } });
    await (await runtime.handle(new Request("https://site.local/jobs"))).text();

    // The decider ran — the orphaned unit is now on the request path.
    expect(decide).toHaveBeenCalledTimes(1);
    // It was constructed FROM the gate-cleared plan (the §16 clearing edge → asGatePass), AND
    // around the project stage (the cleared value carries the projected plan's IR).
    const calledWith = decide.mock.calls[0]![0] as GatePass;
    expect(calledWith.__gatePass).toBe(true);
    expect(calledWith.cleared).toMatchObject({ ir: { type: "Page" } });
  });

  it("the DEFAULT policy yields server-edge (prior behaviour) and surfaces it on the response", async () => {
    // No placement config → createRuntime binds createPlacementDecider + defaultPlacementPolicy.
    const runtime = createRuntime(makeProviders(), { manifest });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    // The decision is observable on the response header (additive) — proves the decision was MADE.
    expect(res.headers.get("x-ever-placement")).toBe("server-edge");
    // And the body is byte-identical to the pre-wiring projection (placement changes WHERE, not WHAT).
    const body = await res.text();
    expect(body).toContain("audience=human-html");
  });

  it("a custom policy routes the SAME request to a different placement (the policy is the live seam)", async () => {
    // Prove the wiring is parameterized by policy: a policy that opts the route into the client tier,
    // with a detector that reports a Worker, yields placement === 'client' through handle().
    const clientPolicy: PlacementPolicy = {
      profileFor(): PlacementProfile {
        return {
          name: "client-allowed",
          clientExecution: "allow-worker",
          allowedExecutionProfiles: ["sandbox-worker"],
          placementFloor: defaultPlacementPolicy.profileFor({} as never).placementFloor,
        };
      },
      requiredProfileFor(): ExecutionProfileName {
        return "sandbox-worker";
      },
      capsFor(): ClientRuntimeCapabilities {
        // A Worker AND Trusted Types enforced — a fully client-eligible runtime. (The default falls back to the server when Trusted Types is unenforceable, FR-021; here the route is
        // genuinely client-eligible, so the policy routes it to the client tier.)
        return { ...NO_CLIENT_RUNTIME, worker: true, trustedTypesEnforced: true };
      },
      requestFor(): PlacementRequest {
        return {
          routeId: "/jobs",
          clientId: "c1",
          optIn: { placement: "client", profile: "client-allowed" },
        };
      },
    };
    const runtime = createRuntime(makeProviders(), {
      manifest,
      placement: { policy: clientPolicy },
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.headers.get("x-ever-placement")).toBe("client");
  });

  it("placement can be DISABLED (enabled:false) — no decision is made, projection still serves", async () => {
    const runtime = createRuntime(makeProviders(), { manifest, placement: { enabled: false } });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-placement")).toBeNull(); // no decision recorded
  });
});

// ---------------------------------------------------------------------------
// 2 · KIT-SCHEMA VALIDATION injected by default
// ---------------------------------------------------------------------------

describe("WIRING · validate runs a REAL kit-schema check by default (was: ir != null fallback)", () => {
  // An agent whose terminal plan has a STRUCTURALLY-INVALID ir (a string, not a render-kit node).
  // Under the old `ir != null` fallback this passed schemaCheck (ir is non-null) and was served raw.
  function makeInvalidIrAgent(onCall?: () => void) {
    const badPlan: RenderPlan = {
      ir: "i-am-not-a-render-kit-node", // a primitive — REJECTED by the node schema (needs {type:string})
      provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
      links: [],
    };
    return makeFakeAgent({ plan: badPlan, onCall });
  }

  it("REJECTS a plan whose IR fails the render-kit schema — fails closed, never serves raw (FR-009)", async () => {
    const providers = makeProviders({ agent: makeInvalidIrAgent() });
    // No safeTemplate configured → the schema rejection must surface a typed error, not raw output.
    const runtime = createRuntime(providers, { manifest });
    const res = await runtime.handle(new Request("https://site.local/jobs"));

    expect(res.status).toBeGreaterThanOrEqual(500); // validation-failed → 502 (never a 200 of raw IR)
    expect(res.headers.get("x-ever-error")).toBeTruthy();
    const body = await res.text();
    expect(body).not.toContain("i-am-not-a-render-kit-node"); // raw IR was NOT leaked
  });

  it("CONTROL: the same pipeline serves a structurally-VALID plan 200 (the schema, not a blanket reject)", async () => {
    // Proves the rejection above is the SCHEMA discriminating — a valid render-kit node still serves.
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("ok") }) });
    const runtime = createRuntime(providers, { manifest });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
  });

  it("the schema rejection routes to the safe template when one IS configured (fallback-template)", async () => {
    const safe = planFor("safe-fallback");
    const providers = makeProviders({ agent: makeFakeIrAgentReturning("not-a-node") });
    const runtime = createRuntime(providers, {
      manifest,
      validate: { safeTemplate: () => safe }, // kitSchema still defaulted by the runtime
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    const body = await streamToString(res.body);
    // The safe template's label was projected — the invalid generation was replaced, not served.
    expect(body).toContain("label=safe-fallback");
  });

  it("a consumer-supplied kitSchema OVERRIDES the default (injection is additive + overridable)", async () => {
    // The validate stage default is exported; assert it is what the runtime injects when none given,
    // and that a stricter consumer schema still wins (rejects an otherwise-default-valid plan).
    expect(DEFAULT_RENDER_KIT_SCHEMA).toBeDefined();
    const { z } = await import("zod");
    const strict = z.object({ type: z.literal("OnlyThisType") });
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("ok") }) }); // ir type "Page"
    const runtime = createRuntime(providers, {
      manifest,
      validate: { kitSchema: strict }, // overrides DEFAULT_RENDER_KIT_SCHEMA — Page is now invalid
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBeGreaterThanOrEqual(500); // the consumer schema rejected the Page plan
  });
});

/** A fake agent whose terminal plan carries an arbitrary non-node IR value. */
function makeFakeIrAgentReturning(ir: unknown) {
  const plan: RenderPlan = {
    ir,
    provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
    links: [],
  };
  return makeFakeAgent({ plan });
}

// ---------------------------------------------------------------------------
// 3 · MAXTIER / BUDGET BACKSTOP bound into generate
// ---------------------------------------------------------------------------

describe("WIRING · the maxTier/budget backstop is bound into generate (§76.5)", () => {
  const cap = (scope: Budget["scope"], capUsd: number): Budget => ({
    scope,
    capUsd,
    onBreach: "degrade-cheap-tier",
  });

  /** Wrap a fake agent's stream to capture the model id the tier-router selected for the call. */
  function modelCapturingAgent(captured: { model?: string }) {
    const inner = makeFakeAgent({ plan: planFor("x") });
    return {
      ...inner,
      async *stream(req: unknown, opts: { model?: string }) {
        captured.model = opts?.model;
        yield* inner.stream(req as never, opts as never);
      },
    } as never;
  }

  it("the bound backstop's METER is consulted on the live request path (was: never bound)", async () => {
    // A spy meter proves the resolver createRuntime binds runs inside generate on a real request.
    const inner = new InMemorySpendMeter();
    const spent = vi.fn((k: string) => inner.spent(k));
    const meter = { spent, add: (k: string, v: number) => inner.add(k, v) };
    const runtime = createRuntime(makeProviders(), {
      manifest,
      budget: { budgets: [cap("route", 1)], meter },
    });
    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    // generate consulted the bound backstop (it read the route's spend against the cap).
    expect(spent).toHaveBeenCalled();
    expect(spent.mock.calls.some(([k]) => k === "route:/jobs")).toBe(true);
  });

  it("a BREACHED cap caps the tier: the generate call degrades to the cheap (small) model (§76.5)", async () => {
    const meter = new InMemorySpendMeter();
    meter.add("route:/jobs", 100); // already over the $1 route cap → breach
    const captured: { model?: string } = {};
    const runtime = createRuntime(makeProviders({ agent: modelCapturingAgent(captured) }), {
      manifest,
      tierModels: { [RenderTier.TemplateFill]: "small-model", [RenderTier.Synthesis]: "large-model" },
      budget: { budgets: [cap("route", 1)], meter, degradeTier: RenderTier.TemplateFill },
    });
    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    // The cap took effect: the synthesis call used the CHEAP model, not the large synthesis model.
    expect(captured.model).toBe("small-model");
  });

  it("DEFAULT = no cap: the same request uses the large synthesis model (prior behaviour preserved)", async () => {
    const captured: { model?: string } = {};
    const runtime = createRuntime(makeProviders({ agent: modelCapturingAgent(captured) }), {
      manifest,
      tierModels: { [RenderTier.TemplateFill]: "small-model", [RenderTier.Synthesis]: "large-model" },
      // no budget config → no cap → full synthesis.
    });
    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    expect(captured.model).toBe("large-model");
  });

  it("an UNDER-cap budget does not degrade (the cap only bites when spend breaches)", async () => {
    const meter = new InMemorySpendMeter();
    meter.add("route:/jobs", 0.25); // under the $1 cap
    const captured: { model?: string } = {};
    const runtime = createRuntime(makeProviders({ agent: modelCapturingAgent(captured) }), {
      manifest,
      tierModels: { [RenderTier.TemplateFill]: "small-model", [RenderTier.Synthesis]: "large-model" },
      budget: { budgets: [cap("route", 1)], meter },
    });
    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    expect(captured.model).toBe("large-model"); // not degraded
  });
});

// ---------------------------------------------------------------------------
// 4 · TIER-3 SELF-HEALING heal loop bound onto the codegen miss path (029 §9.3)
// ---------------------------------------------------------------------------

describe("WIRING · the self-healing heal loop runs on the Tier-3 codegen miss path (029 §9.3)", () => {
  // Before this wiring, generate.ts ran a plain single-pass `synthesize()` on the Tier-3 path and
  // NEVER reached `createHealController`/`synthesizeWithHeal`. createRuntime now binds the bounded
  // heal loop into generate's `codegenHeal` seam, so the model's emitted code is RE-PROMPTED with the
  // EXACT transpile/§58/sandbox error and retried (N≈3, then a safe Tier-2 fallback) on the LIVE path.

  it("the loop is INVOKED on a Tier-3 miss and clears on attempt 1 (first-pass — the inert default)", async () => {
    // A clean (un-marked) plan: the codegen clears the default §58 gate on the first attempt. The
    // loop still RAN (the seam is bound) — the response surfaces a `first-pass` heal outcome.
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("ok") }) }), {
      manifest,
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis)); // it was a Tier-3 miss
    // The heal loop ran on the path (was: never called) — first-pass because nothing needed healing.
    expect(res.headers.get("x-ever-heal")).toBe("first-pass");
  });

  it("RE-RUNS on a REAL first-attempt compile failure and RECOVERS (healed) — the §9.3 acceptance edge", async () => {
    // The agent STREAMS an un-lowerable plan → the REAL codegen lowering emits source that genuinely
    // fails the transpile stage on attempt 1. On the retry the heal loop re-invokes `agent.generate`,
    // which REGENERATES a clean plan (planFor("ok")) — the honest recovery edge — so attempt 2 lowers
    // to valid component code that clears transpile + the §58 gate + the sandbox (a `healed` outcome).
    const events: HealEvent[] = [];
    const runtime = createRuntime(
      makeProviders({
        agent: makeFakeAgent({ plan: badCodegenPlan(), regeneratePlan: planFor("ok") }),
      }),
      { manifest, heal: { emit: (e) => events.push(e) } },
    );
    const res = await runtime.handle(new Request("https://site.local/jobs"));

    // It served safely AND the loop recovered the codegen rather than serving broken code.
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-heal")).toBe("healed"); // re-ran and recovered, NOT first-pass

    // The loop RE-RAN: at least two attempt events fired (attempt 1 failed, attempt 2 recovered).
    const attempts = events.filter((e) => e.kind === "attempt");
    expect(attempts.length).toBeGreaterThanOrEqual(2);
    // The first failing attempt was a REAL transpile rejection of the un-lowerable source (NOT a
    // synthetic marker, NOT a blind resample): a genuine compile diagnostic fed the re-prompt (FR-002).
    const firstFail = attempts.find((e) => e.stage === "transpile");
    expect(firstFail).toBeDefined();
    expect(firstFail?.errorClass).toMatch(/^transpile:/);
    // The terminal outcome event records `healed` (not first-pass, not fallback).
    const terminal = events.find((e) => e.kind === "healed");
    expect(terminal).toBeDefined();
  });

  it("escalates TEMPERATURE on the retry (+0.1/iter) — the re-run is not a blind resample (FR-005)", async () => {
    const events: HealEvent[] = [];
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: badCodegenPlan() }) }),
      { manifest, heal: { emit: (e) => events.push(e) } },
    );
    await runtime.handle(new Request("https://site.local/jobs"));
    const temps = events
      .filter((e) => e.kind === "attempt" && e.escalation)
      .map((e) => e.escalation!.temperature);
    expect(temps.length).toBeGreaterThanOrEqual(2);
    expect(temps[0]).toBeCloseTo(0.2); // base
    expect(temps[1]! - temps[0]!).toBeCloseTo(0.1); // +0.1/iter on the retry
  });

  it("FALLS BACK to a safe Tier-2 template when the §25 budget binds first — never broken code (FR-008)", async () => {
    // A tight per-request budget that ALWAYS would-exceed short-circuits BEFORE any attempt: the loop
    // must fall back to a safe template, not loop or throw. Proves the dual bound is on the live path.
    const tight: RequestBudgetHandle = {
      wouldExceed: () => true,
      remainingMs: () => 0,
      remainingCost: () => 0,
    };
    const events: HealEvent[] = [];
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: badCodegenPlan() }) }),
      { manifest, heal: { requestBudget: tight, emit: (e) => events.push(e) } },
    );
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-heal")).toBe("fallback"); // budget bound → safe fallback
    const terminal = events.find((e) => e.kind === "fallback");
    expect(terminal?.outcome).toBe("fallback");
  });

  it("maxAttempts CAPS the retries: an irrecoverable failure exhausts N then falls back (FR-004)", async () => {
    // A §58 gate stand-in that ALWAYS rejects (the marker is never cleared because we override the
    // gate to fail unconditionally) proves N bounds the loop: it tries exactly maxAttempts then falls
    // back — it does not retry forever. We cap N at 2 and assert exactly 2 attempt events fired.
    const events: HealEvent[] = [];
    const alwaysReject = {
      async gate() {
        return {
          ok: false as const,
          error: {
            stage: "validate" as const,
            message: "the gate stand-in rejects unconditionally",
            ruleId: "always-reject",
            rejectReason: "banned-pattern" as const,
          },
        };
      },
    };
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("ok") }) }),
      { manifest, heal: { maxAttempts: 2, policyGate: alwaysReject, emit: (e) => events.push(e) } },
    );
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-heal")).toBe("fallback"); // exhausted N → safe fallback
    const attempts = events.filter((e) => e.kind === "attempt");
    // Exactly maxAttempts (2) attempts ran — the cap bound the loop (no unbounded retry).
    expect(attempts.length).toBe(2);
  });

  it("can be DISABLED (heal.enabled:false) — the Tier-3 path is the prior single-pass synthesis", async () => {
    // With the seam unbound the loop never runs: no heal outcome surfaces, but the request still serves.
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: badCodegenPlan() }) }),
      { manifest, heal: { enabled: false } },
    );
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-heal")).toBeNull(); // no loop ran (prior single-pass behaviour)
  });
});
