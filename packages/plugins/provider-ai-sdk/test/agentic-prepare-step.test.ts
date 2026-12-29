/**
 * agentic-prepare-step.test.ts — the v2 render-loop knobs not covered by agentic-loop.test.ts
 * (027-agentic-primitives §16b.3, FR-011, FR-012, FR-013, scenarios 7 & 9).
 *
 * Focus: the parts of the budgeted render loop (driven via the functional `generateText`/`streamText`
 * + `stopWhen` API — the same loop ai@7's `ToolLoopAgent` class wraps) that the sibling suite leaves
 * untested:
 *   - prepareStep (FR-011): per-step context engineering — the core vendor-free StepDirective
 *     (model swap / activeTools / toolChoice / skill+memory selection) is mapped to the AI SDK v7
 *     `prepareStep` callback shape, runs BEFORE each step, and surfaces the per-step skill/memory
 *     selection back to the runner via onDirective;
 *   - stop tools (§16b.3, scenario 7): an `execute`-less ToolDef is registered as a STOP SIGNAL
 *     (no callable execute), distinguished by the core `isStopTool`;
 *   - legacy per-turn tools (buildToolSet) clear the §58 gate and a deny degrades to DATA;
 *   - memory path normalization: a model-supplied `/memory/...` path normalizes to the same key as
 *     the bare path, and update/list flow through the gated tool layer;
 *   - the STREAM path surfaces the same primitives (skills+memory+tools+stopWhen+prepareStep) the
 *     generate path does (scenario 9 across both entrypoints).
 *
 * The `ai` module is mocked: NO network, NO real LLM, NO filesystem.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

const generateText = vi.fn();
const streamText = vi.fn();

vi.mock("ai", () => {
  return {
    Output: { object: (spec: unknown) => ({ __output: spec }) },
    gateway: (id: string) => ({ __model: id }),
    createGateway: (_opts: { apiKey?: string }) => (id: string) => ({ __model: id }),
    dynamicTool: (cfg: unknown) => ({ __tool: cfg }),
    // jsonSchema() wraps a JSON Schema into the SDK's Schema (memory-tool.ts's PATH_SCHEMA); the mock
    // preserves the JSON-schema-bearing shape so the loop stores it verbatim into the tool.
    jsonSchema: (schema: unknown) => ({ jsonSchema: schema }),
    isStepCount: (n: number) => ({ __stop: "stepCount", n }),
    hasToolCall: (name: string) => ({ __stop: "hasToolCall", name }),
    isLoopFinished: () => ({ __stop: "isLoopFinished" }),
    generateText: (opts: unknown) => generateText(opts),
    streamText: (opts: unknown) => streamText(opts),
  };
});

const { AiSdkAgent } = await import("../src/agent.js");
const { toAiPrepareStep, buildAgenticToolSet, buildToolSet } = await import("../src/tool-loop.js");
const { unstorageMemoryStore, buildMemoryTools, MEMORY_ROOT } = await import("../src/memory-tool.js");
const { isStopTool } = await import("../src/tokens.js");
const { modelRefToString } = await import("@ever-zero/core");
const { planSchema, validPlan, fakeConfig, fakeSecret } = await import("./fixtures.js");

import type {
  PolicyGateHook,
  PrimitiveAccess,
  CoreToolSet,
  StepDirective,
  PrepareStep,
  ModelRef,
} from "../src/tokens.js";
import type { LoopEvent, PrepareStepResultModel } from "../src/tool-loop.js";

/**
 * Read the mocked dynamicTool config our `ai` mock stashes under `__tool` (so a test can invoke a
 * tool's `execute` directly). The vendor `Tool` type does not overlap the mock shape, so the
 * extraction routes through `unknown` (the TS-suggested form) rather than `any`/@ts-ignore.
 */
function toolExec(
  set: Record<string, unknown>,
  name: string,
): { execute: (args: unknown) => Promise<string> } {
  const cfg = (set[name] as unknown as { __tool: { execute: (args: unknown) => Promise<string> } }).__tool;
  return cfg;
}

/** A gate that records every access and denies any matching `deny`. */
function recordingGate(deny?: (a: PrimitiveAccess) => boolean): {
  gate: PolicyGateHook;
  seen: PrimitiveAccess[];
} {
  const seen: PrimitiveAccess[] = [];
  const gate: PolicyGateHook = {
    async check(access) {
      seen.push(access);
      if (deny?.(access)) return { allow: false, reason: `denied:${JSON.stringify(access)}` };
      return { allow: true };
    },
  };
  return { gate, seen };
}

/** An in-memory unstorage-style backend (the swappable `unstorage` driver edge, §43). */
function memoryDriver() {
  const map = new Map<string, string>();
  return {
    store: map,
    async getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    async setItem(k: string, v: string) {
      map.set(k, v);
    },
    async removeItem(k: string) {
      map.delete(k);
    },
    async getKeys(base?: string) {
      const keys = [...map.keys()];
      return base ? keys.filter((k) => k.startsWith(base)) : keys;
    },
  };
}

function opts(extra: Record<string, unknown> = {}) {
  return {
    providerOptions: { outputSchema: planSchema, kitVersion: "1.0.0", dataVersion: "d1", tier: 3 },
    ...extra,
  } as never;
}

beforeEach(() => {
  generateText.mockReset();
  streamText.mockReset();
});

// ---------------------------------------------------------------------------------------------
// prepareStep (FR-011): the per-step context-engineering callback.
// ---------------------------------------------------------------------------------------------

describe("toAiPrepareStep — core StepDirective → v7 prepareStep (FR-011, §16b.3)", () => {
  /** A resolver that turns a directive's ModelRef into a tagged v7 model (vendor edge stand-in).
   *  Mirrors the agent's real `#resolveStepModel` (modelRefToString → gw.model(id)). */
  const resolveModel = (d: StepDirective): PrepareStepResultModel | undefined =>
    d.model ? ({ __model: modelRefToString(d.model) } as unknown as PrepareStepResultModel) : undefined;

  it("returns undefined when no prepareStep is supplied (use outer settings, FR-002 baseline)", () => {
    expect(toAiPrepareStep(undefined, resolveModel)).toBeUndefined();
  });

  it("runs BEFORE each step and maps model swap + activeTools + toolChoice for that step", async () => {
    const cheap: ModelRef = { provider: "anthropic", model: "claude-haiku-4-5" };
    const calls: number[] = [];
    const prepareStep: PrepareStep = (ctx) => {
      calls.push(ctx.step);
      // Step 0: cheap model + restrict to a single tool; later steps: open up tool choice.
      if (ctx.step === 0) {
        return { model: cheap, activeTools: ["pg.query"], toolChoice: { tool: "pg.query" } };
      }
      return { toolChoice: "auto" };
    };
    const v7 = toAiPrepareStep(prepareStep, resolveModel);
    expect(v7).toBeDefined();

    // Simulate v7 invoking the callback before step 0.
    const step0 = await v7!({ stepNumber: 0, steps: [] } as never);
    expect(step0).toMatchObject({
      model: { __model: "anthropic/claude-haiku-4-5" }, // the per-step model swap was routed
      activeTools: ["pg.query"], // the active tool set was restricted for this step
      toolChoice: { type: "tool", toolName: "pg.query" }, // a named tool-choice → v7 object shape
    });

    // Step 1: only a string toolChoice; no model swap (keeps the outer model).
    const step1 = await v7!({ stepNumber: 1, steps: [{ x: 1 }] } as never);
    expect(step1).toMatchObject({ toolChoice: "auto" });
    expect((step1 as { model?: unknown }).model).toBeUndefined();

    // The callback ran before BOTH steps, in order (FR-011: runs before each step).
    expect(calls).toEqual([0, 1]);
  });

  it("threads the previous step's lastOutput into the core StepContext (per-step engineering)", async () => {
    let seenLast: unknown;
    const prepareStep: PrepareStep = (ctx) => {
      seenLast = ctx.lastOutput;
      return {};
    };
    const v7 = toAiPrepareStep(prepareStep, resolveModel);
    await v7!({ stepNumber: 2, steps: [{ a: 1 }, { a: 2 }] } as never);
    // lastOutput is the LAST element of the prior steps (the most recent observation).
    expect(seenLast).toEqual({ a: 2 });
  });

  it("returns undefined for a step whose directive sets nothing (use outer settings)", async () => {
    const v7 = toAiPrepareStep(() => ({}), resolveModel);
    const result = await v7!({ stepNumber: 0, steps: [] } as never);
    expect(result).toBeUndefined();
  });

  it("surfaces the per-step skill/memory SELECTION to the runner via onDirective (FR-011)", async () => {
    const driver = memoryDriver();
    const mem = unstorageMemoryStore(driver);
    const selected: { step: number; skills?: number; hasMemory: boolean }[] = [];
    const prepareStep: PrepareStep = (ctx) => {
      // step 0 selects a skill + memory for the step; v7's surface can't carry these, so the
      // runner gets them through onDirective.
      if (ctx.step === 0) {
        return {
          skills: [
            { id: "s1", manifest: { name: "s1", description: "d" }, async loadBody() { return { instructions: "x" }; } },
          ],
          memory: mem,
        };
      }
      return {};
    };
    const v7 = toAiPrepareStep(prepareStep, resolveModel, (step, directive) => {
      selected.push({
        step,
        ...(directive.skills ? { skills: directive.skills.length } : {}),
        hasMemory: directive.memory !== undefined,
      });
    });
    await v7!({ stepNumber: 0, steps: [] } as never);
    await v7!({ stepNumber: 1, steps: [{}] } as never);
    expect(selected).toEqual([
      { step: 0, skills: 1, hasMemory: true },
      { step: 1, hasMemory: false },
    ]);
  });
});

describe("agent.generate — prepareStep is wired into the loop (FR-011, scenario 7)", () => {
  it("passes a v7 prepareStep callback through providerOptions; the model swap routes via the gateway", async () => {
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
    });

    const prepareStep: PrepareStep = (ctx) =>
      ctx.step === 0 ? { model: { provider: "anthropic", model: "claude-haiku-4-5" }, activeTools: ["pg.query"] } : {};

    let seenPrepare: ((arg: unknown) => unknown) | undefined;
    generateText.mockImplementation(async (o: { prepareStep?: (arg: unknown) => unknown }) => {
      seenPrepare = o.prepareStep;
      return { experimental_output: validPlan };
    });

    const tools: CoreToolSet = {
      "pg.query": { name: "pg.query", inputSchema: planSchema as never, source: "plugin", execute: async () => ({ rows: 1 }) },
    };

    // prepareStep is a callback → threaded through providerOptions.prepareStep (request.ts slice).
    await agent.generate(
      "render",
      opts({ tools, providerOptions: { outputSchema: planSchema, kitVersion: "1", tier: 3, prepareStep } }),
    );

    expect(seenPrepare).toBeDefined();
    // Drive the callback the way v7 would: step 0 returns the routed model swap + restricted tools.
    const step0 = (await seenPrepare!({ stepNumber: 0, steps: [] })) as { model?: { __model?: string }; activeTools?: string[] };
    expect(step0.model?.__model).toBe("anthropic/claude-haiku-4-5"); // routed through the gateway
    expect(step0.activeTools).toEqual(["pg.query"]);
  });

  it("applies a per-step skill DIRECTIVE: onDirective reaches prepareStep and the per-step skill is GATED (re-audit #2)", async () => {
    // The §58 gate records every access; this is how we prove the per-step skill directive actually
    // reached the runner (it would otherwise be computed in toAiPrepareStep and thrown away).
    const { gate, seen } = recordingGate();
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      gate,
    });

    const stepSkill = {
      id: "schema-introspect",
      manifest: { name: "schema-introspect", description: "Introspect the DB schema for this step." },
      async loadBody() {
        return { instructions: "# Introspect — NOT in the prompt up front" };
      },
    };
    // Step 0 selects a per-step skill (v7's surface can't carry it — it MUST flow via onDirective);
    // step 1 selects nothing. A multi-step turn drives prepareStep before each step.
    const prepareStep: PrepareStep = (ctx) =>
      ctx.step === 0 ? { skills: [stepSkill], activeTools: ["pg.query"] } : {};

    let seenPrepare: ((arg: unknown) => unknown) | undefined;
    generateText.mockImplementation(async (o: { prepareStep?: (arg: unknown) => unknown }) => {
      seenPrepare = o.prepareStep;
      return { experimental_output: validPlan };
    });

    const tools: CoreToolSet = {
      "pg.query": { name: "pg.query", inputSchema: planSchema as never, source: "plugin", execute: async () => ({ rows: 1 }) },
    };
    await agent.generate(
      "introspect then render",
      opts({ tools, providerOptions: { outputSchema: planSchema, kitVersion: "1", tier: 3, prepareStep } }),
    );
    expect(seenPrepare).toBeDefined();

    // Drive the loop the way v7 would: step 0 (per-step skill), then step 1 (nothing). AWAITING the
    // callback is load-bearing — the per-step skill GATE is async and must complete before the step.
    const step0 = (await seenPrepare!({ stepNumber: 0, steps: [] })) as { activeTools?: string[] };
    expect(step0.activeTools).toEqual(["pg.query"]); // the directive reached prepareStep + mapped
    await seenPrepare!({ stepNumber: 1, steps: [{ rows: 1 }] });

    // PROOF the directive's skill SELECTION was applied (not discarded): the §58 gate was consulted
    // for the per-step skill at level 1 (the step's disclosure) — exactly once, for step 0's skill.
    const skillAccesses = seen.filter((a) => a.kind === "skill") as Array<{ kind: "skill"; skill: string; level: number }>;
    expect(skillAccesses).toEqual([{ kind: "skill", skill: "schema-introspect", level: 1 }]);
  });

  it("a DENIED per-step skill degrades: the skill is dropped from the step, never crashes (FR-014, FR-021)", async () => {
    // The gate denies the per-step skill; the step must still proceed (degrade, not throw/bypass).
    const { gate, seen } = recordingGate((a) => a.kind === "skill");
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      gate,
    });
    const stepSkill = {
      id: "blocked",
      manifest: { name: "blocked", description: "A per-step skill the gate denies." },
      async loadBody() {
        return { instructions: "# blocked body" };
      },
    };
    const prepareStep: PrepareStep = (ctx) => (ctx.step === 0 ? { skills: [stepSkill] } : {});

    let seenPrepare: ((arg: unknown) => unknown) | undefined;
    generateText.mockImplementation(async (o: { prepareStep?: (arg: unknown) => unknown }) => {
      seenPrepare = o.prepareStep;
      return { experimental_output: validPlan };
    });
    await agent.generate(
      "render",
      opts({ providerOptions: { outputSchema: planSchema, kitVersion: "1", tier: 3, prepareStep } }),
    );
    // The denied skill directive does not throw; the step returns undefined (nothing else set).
    const step0 = await seenPrepare!({ stepNumber: 0, steps: [] });
    expect(step0).toBeUndefined();
    // The gate WAS consulted (and denied) for the per-step skill — the access was attempted, gated.
    expect(seen.some((a) => a.kind === "skill" && (a as { skill: string }).skill === "blocked")).toBe(true);
  });

  it("baseline: no prepareStep set → no prepareStep key on the vendor call (FR-002, zero cost)", async () => {
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
    });
    let hadPrepare = true;
    generateText.mockImplementation(async (o: Record<string, unknown>) => {
      hadPrepare = "prepareStep" in o;
      return { experimental_output: validPlan };
    });
    await agent.generate("render", opts());
    expect(hadPrepare).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Stop tools (§16b.3, scenario 7): an execute-less ToolDef ends the loop.
// ---------------------------------------------------------------------------------------------

describe("buildAgenticToolSet — an execute-less tool is a STOP SIGNAL (§16b.3, scenario 7)", () => {
  it("registers a stop tool with NO callable execute; isStopTool narrows the core def", () => {
    const stopDef = { name: "final_answer", inputSchema: planSchema as never, source: "plugin" as const };
    // The core helper recognizes the absent execute as a stop signal.
    expect(isStopTool(stopDef)).toBe(true);

    const set = buildAgenticToolSet({ final_answer: stopDef }, () => {}, recordingGate().gate);
    // A stop tool bypasses the mocked dynamicTool (no `__tool` wrapper) and carries NO execute, so
    // the loop ends on the call rather than feeding a result back (§16b.3, isStopTool).
    const registered = set["final_answer"] as unknown as { __tool?: { execute?: unknown }; execute?: unknown };
    const tool = registered.__tool ?? registered;
    expect((tool as { execute?: unknown }).execute).toBeUndefined();
  });

  it("a normal (execute-bearing) tool in the same set still runs and frames its result as DATA", async () => {
    const tools: CoreToolSet = {
      stop_here: { name: "stop_here", inputSchema: planSchema as never, source: "plugin" },
      "pg.query": { name: "pg.query", inputSchema: planSchema as never, source: "plugin", execute: async () => ({ rows: 7 }) },
    };
    const set = buildAgenticToolSet(tools, () => {}, recordingGate().gate);
    const callable = toolExec(set, "pg.query");
    const out = await callable.execute({ q: "select 1" });
    expect(out).toContain("<tool-result");
    expect(out).toContain("rows");
  });
});

// ---------------------------------------------------------------------------------------------
// Legacy per-turn tools (buildToolSet): gated + deny degrades.
// ---------------------------------------------------------------------------------------------

describe("buildToolSet — legacy per-turn tools clear the §58 gate; a deny degrades (FR-014, FR-021)", () => {
  it("invokes the user tool when allowed and frames the result as DATA, emitting call+result events", async () => {
    const events: LoopEvent[] = [];
    const invoke = vi.fn(async () => ({ ok: 1 }));
    const { gate, seen } = recordingGate();
    const set = buildToolSet(
      [{ name: "list_jobs", input: planSchema as never, invoke }],
      (e) => events.push(e),
      gate,
    );
    const tool = toolExec(set, "list_jobs");
    const out = await tool.execute({ team: "x" });
    expect(invoke).toHaveBeenCalledWith({ team: "x" });
    expect(out).toContain("<tool-result");
    expect(seen.some((a) => a.kind === "tool" && a.tool === "list_jobs")).toBe(true);
    expect(events.map((e) => e.kind)).toEqual(["tool-call", "tool-result"]);
  });

  it("a DENIED legacy tool degrades to attributable DATA and NEVER invokes the user fn (FR-021)", async () => {
    const invoke = vi.fn(async () => ({ ok: 1 }));
    const { gate } = recordingGate((a) => a.kind === "tool" && a.tool === "list_jobs");
    const set = buildToolSet([{ name: "list_jobs", input: planSchema as never, invoke }], () => {}, gate);
    const tool = toolExec(set, "list_jobs");
    const out = await tool.execute({ team: "x" });
    expect(out).toContain("denied");
    expect(invoke).not.toHaveBeenCalled(); // the gate blocked it BEFORE execution
  });

  it("works with NO gate supplied (legacy path stays callable without the §58 wiring)", async () => {
    const invoke = vi.fn(async () => ({ ok: 1 }));
    const set = buildToolSet([{ name: "list_jobs", input: planSchema as never, invoke }], () => {});
    const tool = toolExec(set, "list_jobs");
    const out = await tool.execute({ team: "x" });
    expect(invoke).toHaveBeenCalledOnce();
    expect(out).toContain("<tool-result");
  });
});

// ---------------------------------------------------------------------------------------------
// Memory path normalization + update/list through the gated tool layer (§16b.2).
// ---------------------------------------------------------------------------------------------

describe("Memory — path normalization + update/list via the gated tool layer (§16b.2, FR-008)", () => {
  it("a model `/memory/...` path normalizes to the same key as the bare path (same note)", async () => {
    const driver = memoryDriver();
    const mem = unstorageMemoryStore(driver);
    await mem.write("/memory/decisions/x.md", "from the /memory/ form");
    // The bare path addresses the SAME note (the `/memory/` prefix is stripped on normalize).
    expect(await mem.read("decisions/x.md")).toBe("from the /memory/ form");
    // Exactly one underlying key was created, rooted under MEMORY_ROOT.
    expect(driver.store.size).toBe(1);
    const onlyKey = [...driver.store.keys()][0]!;
    expect(onlyKey.startsWith(MEMORY_ROOT.replace(/\/+$/, "").replace(/\/+/g, ":"))).toBe(true);
  });

  it("update overwrites and list returns relative paths, both clearing the gate (FR-014)", async () => {
    const events: LoopEvent[] = [];
    const driver = memoryDriver();
    const mem = unstorageMemoryStore(driver);
    const { gate, seen } = recordingGate();
    const tools = buildMemoryTools(mem, gate, (e) => events.push(e));

    const write = toolExec(tools, "memory.write");
    const update = toolExec(tools, "memory.update");
    const read = toolExec(tools, "memory.read");
    const list = toolExec(tools, "memory.list");

    await write.execute({ path: "notes/a.md", contents: "v1" });
    await update.execute({ path: "notes/a.md", contents: "v2" });
    const readOut = await read.execute({ path: "notes/a.md" });
    expect(readOut).toContain("v2"); // update overwrote v1

    const listOut = await list.execute({ path: "notes" });
    expect(listOut).toContain("notes:a.md"); // list returns the relative (root-stripped) key

    // every op (write/update/read/list) cleared the §58 gate as a memory access.
    const memOps = seen.filter((a) => a.kind === "memory").map((a) => (a as { op: string }).op);
    expect(memOps).toEqual(expect.arrayContaining(["write", "update", "read"]));
    // `list` is gated as a read (memory-tool.ts: list maps to a read gate op).
    expect(memOps.filter((op) => op === "read").length).toBeGreaterThanOrEqual(2);
  });

  it("a denied READ degrades to attributable DATA without touching the store (FR-021)", async () => {
    const driver = memoryDriver();
    const mem = unstorageMemoryStore(driver);
    await mem.write("secret.md", "classified");
    const { gate } = recordingGate((a) => a.kind === "memory" && a.op === "read");
    const tools = buildMemoryTools(mem, gate, () => {});
    const read = toolExec(tools, "memory.read");
    const out = await read.execute({ path: "secret.md" });
    expect(out).toContain("denied");
    expect(out).not.toContain("classified"); // the store was never read
  });
});

// ---------------------------------------------------------------------------------------------
// The STREAM path surfaces the same primitives the generate path does (scenario 9).
// ---------------------------------------------------------------------------------------------

describe("agent.stream — the agentic render surfaces skills+memory+tools+stopWhen (scenario 9)", () => {
  it("unions agentic tools + memory tools, discloses level-1 skill metadata, applies the budget", async () => {
    const { gate, seen } = recordingGate();
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      gate,
    });

    const driver = memoryDriver();
    const memory = unstorageMemoryStore(driver);
    const tools: CoreToolSet = {
      "pg.query": { name: "pg.query", inputSchema: planSchema as never, source: "plugin", execute: async () => ({ rows: 1 }) },
    };
    const skill = {
      id: "seo-audit",
      manifest: { name: "seo-audit", description: "Audit SEO before rendering content pages." },
      async loadBody() {
        return { instructions: "# SEO Audit body — NOT in the prompt" };
      },
    };

    let seenPrompt = "";
    let seenStop: unknown;
    let seenToolKeys: string[] = [];
    streamText.mockImplementation((o: { prompt: string; stopWhen: unknown; tools: Record<string, { __tool: { execute: (a: unknown) => Promise<unknown> } }> }) => {
      seenPrompt = o.prompt;
      seenStop = o.stopWhen;
      seenToolKeys = Object.keys(o.tools);
      return {
        experimental_partialOutputStream: (async function* () {
          // The model "calls" the gated plugin tool during the stream, then yields a partial.
          await o.tools["pg.query"]!.__tool.execute({ q: "select 1" });
          yield { type: "page" };
        })(),
        experimental_output: Promise.resolve(validPlan),
        usage: Promise.resolve({ inputTokens: 2, outputTokens: 3 }),
      };
    });

    const deltas: { kind: string }[] = [];
    for await (const d of agent.stream(
      "render the jobs page",
      opts({ skills: [skill], memory, tools, stopWhen: { kind: "hasToolCall", name: "pg.query" } }),
    )) {
      deltas.push(d);
    }

    // The stream ended in exactly one validated final Output.
    expect(deltas.filter((d) => d.kind === "final")).toHaveLength(1);
    // Level-1 skill metadata is in the prompt; the body is NOT (progressive disclosure, FR-005).
    expect(seenPrompt).toContain("seo-audit");
    expect(seenPrompt).not.toContain("# SEO Audit body");
    // The trajectory budget was applied to the streaming loop too (hasToolCall, FR-013).
    expect(seenStop).toMatchObject({ __stop: "hasToolCall", name: "pg.query" });
    // The loop tool set unions the agentic tool + the memory tools.
    expect(seenToolKeys).toContain("pg.query");
    expect(seenToolKeys).toContain("memory.write");
    // The plugin tool's execution cleared the §58 gate during the stream (FR-014).
    expect(seen.some((a) => a.kind === "tool" && a.tool === "pg.query")).toBe(true);
  });
});
