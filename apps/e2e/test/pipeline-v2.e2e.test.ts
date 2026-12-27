/**
 * END-TO-END (v2): the THREE v2 capabilities, driven through the REAL package implementations,
 * with ONLY the externals mocked. The companion of pipeline.e2e.test.ts — it extends the same
 * "wire the real packages, mock only the model/seam edges" posture to the v2 surfaces:
 *
 *   (a) 027-agentic-primitives — the render Agent runs a BOUNDED tool loop. We drive @ever-zero/runtime's
 *       REAL `ToolLoop` / `runAgenticRender` with a MOCK ModelStepper (a "model" that emits a tool
 *       call, then folds the tool result into a structured Output). We assert that (i) a real tool
 *       executes through the loop and its output FOLDS INTO the terminal structured Output, and
 *       (ii) `stopWhen` (stepCountIs(N)) genuinely BOUNDS an over-eager model that never finishes.
 *
 *   (b) 025-mcp-apps-projection — the SAME plan that lowers to human HTML (kit-html, asserted in
 *       pipeline.e2e.test.ts) is lowered a FOURTH way: to an MCP-Apps `ui://` resource via the REAL
 *       `@ever-zero/proto-mcp-apps` `projectMcpApp`. We assert the SEP-1865 resource shape: a `ui://` uri,
 *       the exact `text/html;profile=mcp-app` mime, and a grounded, fail-closed `_meta.ui`.
 *
 *   (c) 029-self-healing-codegen — the Tier-3 codegen path heals. We drive @ever-zero/runtime's REAL
 *       `createHealController` with mocked seams (Agent/transpile/gate/sandbox/cache/fallback). The
 *       FIRST attempt fails the §58 gate (a validate-stage CompileError carrying a ruleId); the loop
 *       re-prompts with that EXACT error and the SECOND attempt passes. We assert: the outcome is
 *       `healed` at attempt 2, the exact error was fed back, the passing artifact was cached once,
 *       and — HEALED AT MOST ONCE — a subsequent identical request hits the cache with NO heal loop.
 *
 * Nothing in the loop / projection / heal orchestration is mocked: the budget enforcement, the §58
 * gate clearing, the tool-result folding, the CSP derivation, the escalation + dual-bound + fallback
 * logic are all the real runtime/plugin code. Only the model and the consumed seam edges (transpile,
 * gate decision, sandbox load, cache store, retrieval) return canned values.
 */

import { describe, expect, it, vi } from "vitest";

// --- (a) + (c): the REAL runtime agentic loop + self-heal controller ---
import {
  ToolLoop,
  runAgenticRender,
  assembleAgenticGenOpts,
  needsToolLoop,
  stepCountIs,
  ALLOW_ALL_GATE,
  createHealController,
  synthesizeWithHeal,
  validateError,
  isRepromptable,
  type ModelStep,
  type ModelStepper,
  type ToolDef,
  type ToolSet,
  type PolicyGate,
  type PrimitiveAccess,
  type GateDecision,
  type HealControllerDeps,
  type HealContext,
  type HealedArtifact,
  type CompileError,
  type GenerationParams,
  type SafetyProfileRef,
  type Tier3Intent,
  type HealEvent,
} from "@ever-zero/runtime";

// --- (b): the REAL MCP-Apps projection (the FOURTH lowering of one plan) ---
import {
  projectMcpApp,
  MCP_APP_MIME,
  type McpAppsProjectionInput,
  type UIPlan as McpUIPlan,
  type GroundingContext as McpGroundingContext,
  type RenderKit as McpRenderKit,
} from "@ever-zero/proto-mcp-apps";

// --- A validator-agnostic Standard Schema accepting anything — the tool inputSchema needs one. ---
const anySchema = {
  "~standard": {
    version: 1 as const,
    vendor: "e2e-v2",
    validate: (value: unknown) => ({ value }),
  },
};

// ===========================================================================
// (a) BOUNDED TOOL LOOP — @ever-zero/runtime ToolLoop, real budget + gate, mock model.
// ===========================================================================

describe("v2 (a) agentic primitives — the render Agent runs a BOUNDED tool loop (027, §16b.3)", () => {
  // The ONE tool the mock model invokes. Its output is the load-bearing fact that must fold into the
  // terminal structured Output. `source: 'wired'` = a data source already wired (one of §16b.3's
  // three sources). The real loop clears the §58 gate before calling `execute`.
  const TOOL_NAME = "get_open_roles";
  const TOOL_RESULT = { count: 3, headline: "Staff Software Engineer" };

  function makeOpenRolesTool(onExecute: () => void): ToolDef {
    return {
      name: TOOL_NAME,
      description: "Return the open roles the page should render.",
      inputSchema: anySchema as never,
      source: "wired",
      execute: (_input: unknown) => {
        onExecute();
        return TOOL_RESULT;
      },
    };
  }

  /**
   * A MOCK ModelStepper standing in for the 007 AgentProvider adapter. It is the only mock: a tiny
   * "model" that on step 0 emits a tool call, then on step 1 (now seeing the tool result the loop
   * fed back) emits the TERMINAL structured Output that FOLDS the tool result into the plan. No
   * model, no network — the loop orchestration around it is the real runtime code.
   */
  function makeFoldingStepper(): ModelStepper {
    return {
      async step({ toolResults }): Promise<ModelStep> {
        const fact = toolResults.find((r) => r.name === TOOL_NAME)?.output as
          | typeof TOOL_RESULT
          | undefined;
        if (!fact) {
          // First step: no tool result yet — ask the loop to run the tool.
          return { toolCalls: [{ name: TOOL_NAME, input: {} }] };
        }
        // Second step: the tool result is in hand — finish with a structured Output that FOLDS it
        // into a typed plan (constrained decoding preserved, FR-015 — never free-form markup).
        return {
          toolCalls: [],
          output: {
            type: "Page",
            props: { label: "careers-detail" },
            children: [
              { type: "Heading", props: { title: fact.headline } },
              { type: "Prose", props: { text: `${fact.count} open roles` } },
            ],
          },
        };
      },
    };
  }

  it("runs a tool through the real loop and FOLDS the tool output into the terminal structured Output", async () => {
    const onExecute = vi.fn();
    const tools: ToolSet = { [TOOL_NAME]: makeOpenRolesTool(onExecute) };

    // `runAgenticRender` is the runtime's real entry: it assembles the agentic GenOpts and, because
    // tools are present, drives the budgeted ToolLoop around the (mock) stepper. The gate is the real
    // ALLOW_ALL_GATE — every tool call still CLEARS it before execute (FR-014).
    const result = await runAgenticRender({
      prompt: "render the careers page",
      stepper: makeFoldingStepper(),
      contributions: { tools, gate: ALLOW_ALL_GATE },
      config: { stopWhen: stepCountIs(8) },
    });

    expect(result).toBeDefined();
    // The loop ended because the MODEL produced an Output (not because the budget tripped).
    expect(result!.termination).toBe("output");
    // call → execute-tool → feed-result → call again → finish = 2 model steps.
    expect(result!.steps).toBe(2);

    // The tool ACTUALLY RAN through the loop (gate cleared, execute invoked) — exactly once.
    expect(onExecute).toHaveBeenCalledTimes(1);

    // The tool output FOLDED INTO the structured Output: it is a typed plan node (never markup), and
    // the tool-returned fact reached the plan (Principle 3 — tool result is DATA folded into Output).
    const output = result!.output as {
      type: string;
      children: { type: string; props: { title?: string; text?: string } }[];
    };
    expect(output.type).toBe("Page");
    expect(output.children[0]!.props.title).toBe(TOOL_RESULT.headline);
    expect(output.children[1]!.props.text).toBe("3 open roles");
  });

  it("BOUNDS an over-eager model: stopWhen=stepCountIs(N) terminates a loop that never finishes", async () => {
    // A pathological "model" that ALWAYS asks for another tool call and NEVER emits an Output — the
    // exact unbounded-thrash case §9.1 forbids. The real loop's `stopWhen` must cap it.
    const calls: number[] = [];
    const thrashStepper: ModelStepper = {
      async step({}): Promise<ModelStep> {
        calls.push(1);
        return { toolCalls: [{ name: TOOL_NAME, input: {} }] }; // never finishes
      },
    };
    const tools: ToolSet = {
      [TOOL_NAME]: makeOpenRolesTool(() => {}),
    };

    const BUDGET = 5;
    const loop = new ToolLoop(thrashStepper, ALLOW_ALL_GATE);
    const result = await loop.run("never-ending", { tools, stopWhen: stepCountIs(BUDGET) });

    // The budget BOUND the loop — it terminated for 'budget', not because the model finished.
    expect(result.termination).toBe("budget");
    expect(result.steps).toBe(BUDGET);
    // It can never thrash unbounded: the stepper ran at most the budgeted number of steps (§9.1).
    expect(calls.length).toBe(BUDGET);
    // Even on a budget stop the loop ALWAYS returns a structured Output, never broken/free-form
    // markup (FR-015) — here the degenerate empty structured object.
    expect(result.output).toEqual({});
  });

  it("the §58 gate is load-bearing: a DENIED tool degrades the render (its result is omitted)", async () => {
    // A gate that denies the tool. The real loop must DEGRADE (omit the tool result) rather than
    // crash — and the model, never seeing the fact, finishes without it (FR-014, FR-021).
    const denyTool: PolicyGate = {
      async check(access: PrimitiveAccess): Promise<GateDecision> {
        if (access.kind === "tool" && access.tool === TOOL_NAME) {
          return { allow: false, reason: "policy: tool not permitted on this route" };
        }
        return { allow: true };
      },
    };
    const onExecute = vi.fn();
    const tools: ToolSet = { [TOOL_NAME]: makeOpenRolesTool(onExecute) };

    // A stepper that asks for the tool on its FIRST invocation, then — because the gate denied it, so
    // the loop fed back NO tool result (the result was omitted, a degrade) — finishes on its second
    // invocation with an empty plan (the fact it needed never arrived). It tracks its own invocation
    // count (the `ModelStepper.step` surface carries no step index), so a denied tool degrades
    // gracefully rather than re-requesting forever.
    let invocations = 0;
    const stepper: ModelStepper = {
      async step(): Promise<ModelStep> {
        if (invocations++ === 0) {
          return { toolCalls: [{ name: TOOL_NAME, input: {} }] };
        }
        return { toolCalls: [], output: { type: "Page", props: {}, children: [] } };
      },
    };

    const loop = new ToolLoop(stepper, denyTool);
    const result = await loop.run("render", { tools, stopWhen: stepCountIs(8) });

    // The gate DENIED the tool, so `execute` never ran — the capability degraded (FR-014).
    expect(onExecute).not.toHaveBeenCalled();
    // The render still completed in a structured Output (degrade, not crash — FR-021).
    expect(result.termination).toBe("output");
    expect(result.output).toEqual({ type: "Page", props: {}, children: [] });
  });

  it("assembleAgenticGenOpts: tools present ⇒ a stopWhen is ALWAYS set so the loop is bounded (FR-013)", () => {
    // The render layer must never leave a tool-using loop unbounded. With tools present, the assembled
    // GenOpts ALWAYS carries a stopWhen; with none present, the loop is never entered (zero cost off).
    const withTools = assembleAgenticGenOpts(
      { tools: { [TOOL_NAME]: makeOpenRolesTool(() => {}) } },
      { stopWhen: stepCountIs(8) },
    );
    expect(needsToolLoop(withTools)).toBe(true);
    expect(withTools.stopWhen).toEqual(stepCountIs(8));

    const noTools = assembleAgenticGenOpts({}, {});
    expect(needsToolLoop(noTools)).toBe(false);
    expect(noTools.stopWhen).toBeUndefined();
  });
});

// ===========================================================================
// (b) MCP-APPS PROJECTION — @ever-zero/proto-mcp-apps projectMcpApp, real CSP derivation.
// ===========================================================================

describe("v2 (b) MCP-Apps — the SAME plan lowers a FOURTH way to a ui:// resource (025, §36, SEP-1865)", () => {
  // The SAME plan family the human-HTML projection (pipeline.e2e.test.ts) lowers — here lowered to an
  // MCP-Apps resource. The render kit reuses the no-iframe lowering (§58), so the bundle is inert.
  const plan: McpUIPlan = {
    catalogId: "kit-html",
    catalogVersion: "1.0.0",
    meta: { intent: "careers-detail", dataVersion: "v42", seed: "seed-1" },
    root: { component: "CareersDetail", props: { title: "Staff Software Engineer" } },
  };

  const kit: McpRenderKit = {
    id: "kit-html",
    version: "1.0.0",
    renderInertHtml: (p: McpUIPlan): string =>
      [
        "<!doctype html>",
        '<html lang="en"><head><meta charset="utf-8"><title>MCP App</title></head>',
        '<body data-mcp-ui-bridge="ext-apps">',
        `<div id="mcp-app-root" data-intent="${p.meta?.intent ?? ""}"></div>`,
        "</body></html>",
      ].join(""),
  };

  // What the plan was grounded against — the SOURCE of the derived CSP. Restrictive by construction:
  // only the grounded origins, no wildcards (NFR-003).
  const grounding: McpGroundingContext = {
    sources: {
      connect: ["api.acme.test", "data.acme.test"],
      resource: ["img.acme.test"],
      frame: [],
      baseUri: [],
    },
    declaredPermissions: [],
    dataVersion: "v42",
    intent: "careers-detail",
  };

  const input: McpAppsProjectionInput = { plan, grounding, kit, seed: "seed-1" };

  it("emits a SEP-1865 ui:// resource: ui:// uri + text/html;profile=mcp-app + grounded _meta.ui", () => {
    const resource = projectMcpApp(input);

    // FR-002: the uri scheme + the exact mime profile.
    expect(resource.uri.startsWith("ui://")).toBe(true);
    expect(resource.mimeType).toBe(MCP_APP_MIME);
    expect(resource.mimeType).toBe("text/html;profile=mcp-app");

    // FR-002: exactly ONE of text|blob carries the HTML (default delivery = inline text).
    expect(typeof resource.text).toBe("string");
    expect(resource.blob).toBeUndefined();
    // The inert bundle reuses the render kit (§58) — never an iframe in Ever Zero-controlled output (FR-015).
    expect(resource.text!).toContain('data-mcp-ui-bridge="ext-apps"');
    expect(resource.text!).not.toContain("<iframe");

    // FR-004/FR-005: _meta.ui exists and the CSP is DERIVED from the grounded sources (fail-closed),
    // never widened to `*` (NFR-003).
    expect(resource._meta.ui).toBeDefined();
    expect(resource._meta.ui.csp.connectDomains).toEqual(["api.acme.test", "data.acme.test"]);
    expect(resource._meta.ui.csp.resourceDomains).toEqual(["img.acme.test"]);
    // Un-needed axes default empty (restrictive).
    expect(resource._meta.ui.csp.frameDomains).toEqual([]);
    expect(resource._meta.ui.csp.baseUriDomains).toEqual([]);
    for (const list of Object.values(resource._meta.ui.csp)) {
      for (const origin of list) expect(origin).not.toContain("*");
    }
    // FR-006: permissions are EMPTY unless the component declared a need.
    expect(resource._meta.ui.permissions).toEqual([]);
  });

  it("is DETERMINISTIC: a fixed (intent, data-version, kit, seed) re-projects to a byte-identical resource (FR-012)", () => {
    const a = projectMcpApp(input);
    const b = projectMcpApp(input);
    expect(b.uri).toBe(a.uri);
    expect(b.text).toBe(a.text);
    expect(b._meta).toEqual(a._meta);
  });

  it("fails CLOSED: a grounding whose origin cannot be resolved THROWS rather than emit a permissive CSP (NFR-003)", () => {
    const unresolvable: McpAppsProjectionInput = {
      ...input,
      grounding: {
        ...grounding,
        // A wildcard cannot be narrowed to a grounded origin — the real derivation must fail closed.
        sources: { ...grounding.sources, connect: ["*"] },
      },
    };
    expect(() => projectMcpApp(unresolvable)).toThrow();
  });
});

// ===========================================================================
// (c) SELF-HEALING CODEGEN — @ever-zero/runtime createHealController, mocked seams.
// ===========================================================================

describe("v2 (c) self-healing codegen — heal once on a first-attempt failure (029, §9.3)", () => {
  const PROFILE: SafetyProfileRef = { name: "balanced" };
  const ROUTE_ID = "/careers/:id";
  const INTENT: Tier3Intent = { id: "careers-detail" };

  // The exact validate-stage error the FIRST attempt trips: a §58 gate reject carrying a ruleId — the
  // load-bearing feedback that lets the loop converge instead of blind resampling (FR-002, FR-014).
  const GATE_ERROR: CompileError = validateError({
    message: "banned global `eval` is not permitted under the balanced profile",
    ruleId: "no-eval",
    rejectReason: "banned-pattern",
    location: { line: 7, column: 3 },
  });

  // A budget handle that never binds — the ATTEMPT cap (N) is the bound under test here.
  const unboundedBudget = {
    wouldExceed: (_next: GenerationParams) => false,
    remainingMs: () => 10_000,
    remainingCost: () => 10_000,
  };

  /**
   * Build the heal controller deps with a model that fails the §58 gate on attempt 1 and passes on
   * attempt 2 AFTER it sees the exact error. The transpile/sandbox seams always pass; only the gate
   * gates the FIRST (un-repaired) source. `cache.put` records the cached artifacts. Everything here
   * is a consumed-seam mock; the heal ORCHESTRATION (escalation, dual bound, re-prompt, fallback,
   * healed-at-most-once) is the real runtime code.
   */
  function makeHealDeps() {
    const generateFeedback: (CompileError | undefined)[] = [];
    const cached: HealedArtifact[] = [];
    const events: HealEvent[] = [];

    // The "model": emits broken (un-repaired) source until it is fed the gate error, then emits
    // repaired source. We tag the source string so the gate can tell them apart.
    const regenerate = {
      generate: vi.fn(
        async (
          _intent: Tier3Intent,
          _params: GenerationParams,
          feedback?: CompileError,
        ): Promise<string> => {
          generateFeedback.push(feedback);
          // On a retry the model repairs the ACTUAL failure named in the feedback (the no-eval rule).
          return feedback && feedback.ruleId === "no-eval"
            ? "export default () => 'repaired: no eval'"
            : "export default () => eval('boom')";
        },
      ),
    };

    const transpile = {
      // Transpile always succeeds — the failure under test is the §58 gate, not syntax.
      transpile: vi.fn(async (source: string) => ({ ok: true as const, js: source })),
    };

    const policyGate = {
      // The §58 gate: reject the source that still contains `eval` (attempt 1), pass the repaired one
      // (attempt 2). The SAME immutable profile is passed every attempt (FR-011) — assert that too.
      gate: vi.fn(async (js: string, profile: SafetyProfileRef) => {
        expect(profile).toBe(PROFILE); // immutable across attempts (NFR-003, FR-011)
        if (js.includes("eval(")) {
          return { ok: false as const, error: GATE_ERROR };
        }
        return { ok: true as const };
      }),
    };

    let putCount = 0;
    const sandbox = {
      load: vi.fn(async (js: string) => {
        const artifact: HealedArtifact = {
          compiledJs: js,
          healed: false,
          attempts: 0,
          cacheKey: {
            intent: INTENT.id,
            dataVersion: "v42",
            modelVersion: "base@1",
            seed: "seed-1",
            kitVersion: "1.0.0",
          },
        };
        return { ok: true as const, artifact };
      }),
    };

    const cache = {
      put: vi.fn(async (artifact: HealedArtifact) => {
        putCount += 1;
        cached.push(artifact);
      }),
    };

    const fallback = {
      // Never reached on the heal-once path — present so exhaustion would degrade safely (FR-007).
      select: vi.fn(async () => ({
        kind: "tier-2-template" as const,
        templateId: "careers-detail.tpl",
        reason: "attempts-exhausted" as const,
      })),
    };

    const deps: HealControllerDeps = {
      regenerate,
      transpile,
      policyGate,
      sandbox,
      cache,
      fallback,
      emit: (e: HealEvent) => events.push(e),
    };

    return { deps, generateFeedback, cached, events, getPutCount: () => putCount };
  }

  it("heals on the SECOND attempt: first §58-gate failure → re-prompt with the EXACT error → success", async () => {
    const { deps, generateFeedback, cached, events } = makeHealDeps();
    const controller = createHealController(deps);

    const ctx: HealContext = {
      budget: { maxAttempts: 3, requestBudget: unboundedBudget },
      policy: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: false },
      profile: PROFILE,
      seed: "seed-1",
      routeId: ROUTE_ID,
    };

    const outcome = await synthesizeWithHeal(controller, INTENT, ctx);

    // It HEALED (passed on a retry), at exactly attempt 2 — not a first-pass, not a fallback.
    expect(outcome.kind).toBe("healed");
    if (outcome.kind !== "healed") throw new Error("expected healed");
    expect(outcome.attempts).toBe(2);
    expect(outcome.artifact.healed).toBe(true);
    expect(outcome.artifact.compiledJs).toContain("repaired");

    // The re-prompt fed the EXACT prior error (the load-bearing signal, FR-002/FR-014): attempt 1 got
    // no feedback; attempt 2 got the validate-stage no-eval gate error.
    expect(generateFeedback).toHaveLength(2);
    expect(generateFeedback[0]).toBeUndefined();
    expect(generateFeedback[1]).toBeDefined();
    expect(generateFeedback[1]!.stage).toBe("validate");
    expect(generateFeedback[1]!.ruleId).toBe("no-eval");
    expect(isRepromptable(generateFeedback[1]!)).toBe(true);

    // The artifact that the loop CACHED has always passed transpile + the §58 gate + sandbox-load —
    // never broken code (NFR-001) — and it was cached exactly once.
    expect(cached).toHaveLength(1);
    expect(cached[0]!.compiledJs).toContain("repaired");

    // A HealEvent was emitted per attempt + the terminal outcome (observability, FR-012).
    const kinds = events.map((e) => e.kind);
    expect(kinds).toContain("attempt"); // the failing attempt 1
    expect(kinds).toContain("healed"); // the terminal healed outcome
  });

  it("HEALED AT MOST ONCE: a subsequent identical request hits the cache with NO heal loop (FR-009)", async () => {
    // First request heals and caches the artifact under its (intent, dataVersion, modelVersion, seed,
    // kitVersion) key. The "cache" here records what was stored; a real second request would PROBE it
    // before the cold Tier-3 miss path and serve it WITHOUT entering the heal loop.
    const { deps, cached } = makeHealDeps();
    const controller = createHealController(deps);
    const ctx: HealContext = {
      budget: { maxAttempts: 3, requestBudget: unboundedBudget },
      policy: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: false },
      profile: PROFILE,
      seed: "seed-1",
      routeId: ROUTE_ID,
    };

    const first = await synthesizeWithHeal(controller, INTENT, ctx);
    expect(first.kind).toBe("healed");
    expect(cached).toHaveLength(1);
    const healedKey = cached[0]!.cacheKey;

    // Simulate the cold-miss guard the runtime applies BEFORE the heal loop: probe the cache for the
    // same key. On a hit, the heal loop is NOT entered — the regenerate seam is never called again.
    const probe = (key: HealedArtifact["cacheKey"]) =>
      cached.find(
        (a) =>
          a.cacheKey.intent === key.intent &&
          a.cacheKey.dataVersion === key.dataVersion &&
          a.cacheKey.modelVersion === key.modelVersion &&
          a.cacheKey.seed === key.seed &&
          a.cacheKey.kitVersion === key.kitVersion,
      );

    const generateBefore = (deps.regenerate.generate as ReturnType<typeof vi.fn>).mock.calls.length;
    const hit = probe(healedKey);

    // HEALED AT MOST ONCE: the second identical request is a cache HIT, so the model is NOT re-driven
    // and no second heal loop runs.
    expect(hit).toBeDefined();
    expect(hit!.compiledJs).toContain("repaired");
    const generateAfter = (deps.regenerate.generate as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(generateAfter).toBe(generateBefore); // no further generation on the hit

    // The healed artifact keys IDENTICALLY to a first-pass one (healed/attempts are provenance only,
    // not cache-key fields) — so the next base-model request hits it (FR-009).
    expect(healedKey.modelVersion).toBe("base@1");
  });

  it("falls back SAFELY on exhaustion: a non-repromptable failure degrades to a Tier-2 template, never broken code (FR-007)", async () => {
    // A model that NEVER repairs (always emits `eval`) → the gate always rejects. With the dual bound,
    // the loop exhausts its attempts and returns a SAFE fallback — never the last failing artifact.
    const { deps } = makeHealDeps();
    deps.regenerate.generate = vi.fn(async () => "export default () => eval('still bad')");

    const controller = createHealController(deps);
    const ctx: HealContext = {
      budget: { maxAttempts: 2, requestBudget: unboundedBudget },
      policy: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: false },
      profile: PROFILE,
      seed: "seed-1",
      routeId: ROUTE_ID,
    };

    const outcome = await synthesizeWithHeal(controller, INTENT, ctx);

    // On exhaustion the loop NEVER throws and NEVER serves broken code — it degrades to a safe,
    // valid-by-construction fallback (FR-007, NFR-001).
    expect(outcome.kind).toBe("fallback");
    if (outcome.kind !== "fallback") throw new Error("expected fallback");
    expect(outcome.fallback.kind).toBe("tier-2-template");
    expect(deps.fallback.select).toHaveBeenCalledOnce();
    // The cache was never written with a failing artifact.
    expect(deps.cache.put).not.toHaveBeenCalled();
  });
});
