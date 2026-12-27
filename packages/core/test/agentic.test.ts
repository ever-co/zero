/**
 * v2 unit coverage for the render-time AGENTIC PRIMITIVES (feature 027-agentic-primitives, §16b):
 * the `GenOpts` agentic fields (`skills?`/`memory?`/`tools?`/`stopWhen?`) and the seam shapes
 * behind them — Skills (§16b.1, three-level progressive disclosure), Memory (§16b.2, model-driven
 * CRUD, role distinct from grounding), Tool-calling (§16b.3, the bounded loop + stop conditions),
 * and the §58 policy-before-execution gate hook every primitive access clears.
 *
 * Everything is in-process: NO model/LLM, NO real git, NO network, NO real filesystem, NO MCP, NO
 * Stripe. The "skills loader", "memory backend", "tool executor", and "policy gate" are all tiny
 * in-test fakes / spies built on the package's own constructors. The runner that EXECUTES the loop
 * lives in 007-provider-ai-sdk (out of scope here, CON-001) — so where this contract only DECLARES
 * a shape with no behaviour to exercise, the test asserts the contract surface or is an it.todo()
 * with the owning feature as the reason.
 *
 * Acceptance scenarios mirrored from docs/specs/027-agentic-primitives/spec.md.
 *
 * @ever-zero/core · packages/core/test/agentic.test.ts
 */

import { describe, it, expect, vi } from "vitest";

import {
  // skills (§16b.1)
  SKILL_NAME_MAX,
  SKILL_DESCRIPTION_MAX,
  SKILL_NAME_PATTERN,
  isValidSkillName,
  isValidSkillDescription,
  validateSkillManifest,
  // memory (§16b.2)
  MEMORY_ROLE,
  // tools (§16b.3)
  isStopTool,
  // loop (§16b.3, §9.1)
  stepCountIs,
  hasToolCall,
  isLoopFinished,
  defaultStopCondition,
  DEFAULT_STEP_COUNT,
  resolveExhaustionBehavior,
  defaultBudgetExhaustionBehavior,
  // gate (§58)
  ALLOW_ALL_GATE,
  // output
  makeOutput,
} from "../src/index.js";
import type {
  SkillRef,
  SkillBody,
  BundledResource,
  DisclosureLevel,
  MemoryStore,
  ToolDef,
  ToolSet,
  StopCondition,
  PrepareStep,
  StepContext,
  PolicyGateHook,
  PrimitiveAccess,
  GateDecision,
  GenOpts,
  AgentProvider,
  Output,
} from "../src/index.js";
import { fakeSchema, makeFakeAgent } from "./fakes.js";

// ===========================================================================
// SKILLS — §16b.1 / FR-004, FR-005, NFR-008. Open Agent-Skills format + the
// three-level progressive-disclosure load model.
// ===========================================================================

describe("Skills — open-standard manifest validation (FR-004, NFR-008)", () => {
  it("accepts a well-formed manifest at discovery and returns the typed shape", () => {
    const result = validateSkillManifest({
      name: "query-postgres",
      description: "Query a Postgres database and summarise rows.",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.name).toBe("query-postgres");
      expect(result.manifest.description).toContain("Postgres");
    }
  });

  it("REJECTS a name with uppercase/spaces rather than silently loading it (edge case)", () => {
    const upper = validateSkillManifest({ name: "Query Postgres", description: "x" });
    expect(upper.ok).toBe(false);
    if (!upper.ok) expect(upper.issues.join(" ")).toMatch(/name/);
  });

  it("REJECTS a name longer than 64 chars (open-standard constraint)", () => {
    const tooLong = "a".repeat(SKILL_NAME_MAX + 1);
    expect(isValidSkillName(tooLong)).toBe(false);
    const result = validateSkillManifest({ name: tooLong, description: "ok" });
    expect(result.ok).toBe(false);
  });

  it("accepts a name of EXACTLY 64 chars (boundary, inclusive)", () => {
    const exact = "a".repeat(SKILL_NAME_MAX);
    expect(isValidSkillName(exact)).toBe(true);
    expect(SKILL_NAME_PATTERN.test(exact)).toBe(true);
  });

  it("REJECTS an empty description and one over 1024 chars; accepts the boundaries", () => {
    expect(isValidSkillDescription("")).toBe(false);
    expect(isValidSkillDescription("a")).toBe(true);
    expect(isValidSkillDescription("a".repeat(SKILL_DESCRIPTION_MAX))).toBe(true);
    expect(isValidSkillDescription("a".repeat(SKILL_DESCRIPTION_MAX + 1))).toBe(false);
  });

  it("collects MULTIPLE issues when both fields are invalid (no early-load)", () => {
    const result = validateSkillManifest({ name: "BAD NAME", description: "" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.length).toBe(2);
      expect(result.issues.join(" ")).toMatch(/name/);
      expect(result.issues.join(" ")).toMatch(/description/);
    }
  });

  it("REJECTS non-object / null front-matter (a malformed SKILL.md)", () => {
    expect(validateSkillManifest(null).ok).toBe(false);
    expect(validateSkillManifest("not-frontmatter").ok).toBe(false);
    expect(validateSkillManifest(42).ok).toBe(false);
  });

  it("REJECTS a name with an illegal character even within length (e.g. underscore)", () => {
    expect(isValidSkillName("query_postgres")).toBe(false);
    expect(isValidSkillName("query.postgres")).toBe(false);
    expect(isValidSkillName("query-postgres-2")).toBe(true);
  });
});

describe("Skills — three-level progressive disclosure (FR-005, acceptance #2/#3/#4)", () => {
  // A fake skill whose body + bundled script are loaded LAZILY. The spies let us prove level 2
  // and level 3 are NOT touched until the request matches / the script runs on demand.
  function makeFakeSkill(): {
    ref: SkillRef;
    loadBodySpy: ReturnType<typeof vi.fn>;
    openSpy: ReturnType<typeof vi.fn>;
  } {
    const openSpy = vi.fn(async (): Promise<Uint8Array> => new Uint8Array([1, 2, 3]));
    const bundled: BundledResource[] = [
      { path: "scripts/run.sh", kind: "script", open: openSpy },
    ];
    const body: SkillBody = { instructions: "# How to query\n...", bundled };
    const loadBodySpy = vi.fn(async (): Promise<SkillBody> => body);
    const ref: SkillRef = {
      id: "query-postgres",
      manifest: { name: "query-postgres", description: "Query Postgres." },
      loadBody: loadBodySpy,
    };
    return { ref, loadBodySpy, openSpy };
  }

  it("level 1: only manifest (name+description) is available without loading the body", () => {
    const { ref, loadBodySpy, openSpy } = makeFakeSkill();
    // Assembling the prompt reads ONLY the manifest — neither lazy loader runs (acceptance #2).
    expect(ref.manifest.name).toBe("query-postgres");
    expect(ref.manifest.description).toBe("Query Postgres.");
    expect(loadBodySpy).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("level 2: the SKILL.md body loads only on a match, and not the bundled bytes (acceptance #3)", async () => {
    const { ref, loadBodySpy, openSpy } = makeFakeSkill();
    const body = await ref.loadBody();
    expect(loadBodySpy).toHaveBeenCalledTimes(1);
    expect(body.instructions).toContain("How to query");
    // Activating the body does NOT read the level-3 bundled script bytes.
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("level 3: bundled script bytes are read only on demand, never up front (acceptance #4)", async () => {
    const { ref, openSpy } = makeFakeSkill();
    const body = await ref.loadBody();
    const script = body.bundled![0]!;
    expect(script.kind).toBe("script");
    const bytes = await script.open();
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
  });

  it("the disclosure lifecycle ordering is Discovery → Activation → Execution", async () => {
    const order: DisclosureLevel[] = [];
    const ref: SkillRef = {
      id: "s",
      manifest: { name: "s", description: "d" },
      async loadBody() {
        order.push(2);
        return {
          instructions: "body",
          bundled: [
            {
              path: "x",
              kind: "script",
              async open() {
                order.push(3);
                return new Uint8Array();
              },
            },
          ],
        };
      },
    };
    order.push(1); // discovery: metadata in prompt
    const body = await ref.loadBody(); // activation
    await body.bundled![0]!.open(); // execution
    expect(order).toEqual([1, 2, 3]);
  });
});

// ===========================================================================
// MEMORY — §16b.2 / FR-007, FR-008, FR-009. Model-driven CRUD + the role
// invariant (memory ≠ grounding ≠ state.json).
// ===========================================================================

/** A fake unstorage-style in-memory MemoryStore (FS/Redis/KV are the same shape, FR-008). */
function makeFakeMemory(): MemoryStore {
  const store = new Map<string, string>();
  return {
    async read(path) {
      return store.has(path) ? store.get(path)! : null;
    },
    async write(path, contents) {
      store.set(path, contents);
    },
    async update(path, contents) {
      store.set(path, contents);
    },
    async delete(path) {
      store.delete(path);
    },
    async list(prefix) {
      return [...store.keys()].filter((k) => (prefix ? k.startsWith(prefix) : true));
    },
  };
}

describe("Memory — model-driven CRUD persists across sessions (FR-007, acceptance #5)", () => {
  it("a note written in one 'session' is recallable in a later one (same backing store)", async () => {
    const mem = makeFakeMemory();
    await mem.write("/memory/ab-verdict.md", "variant B won at p<0.05");
    // a LATER render (new GenOpts, same MemoryStore instance = same unstorage driver) recalls it.
    const recalled = await mem.read("/memory/ab-verdict.md");
    expect(recalled).toBe("variant B won at p<0.05");
  });

  it("read of a missing path is null, not a throw (well-formed absence)", async () => {
    const mem = makeFakeMemory();
    expect(await mem.read("/memory/nope.md")).toBeNull();
  });

  it("update overwrites and delete removes; list reflects the live set, prefix-filtered", async () => {
    const mem = makeFakeMemory();
    await mem.write("/memory/a.md", "1");
    await mem.write("/memory/b.md", "2");
    await mem.write("/notes/c.md", "3");
    await mem.update("/memory/a.md", "1-updated");
    expect(await mem.read("/memory/a.md")).toBe("1-updated");
    expect((await mem.list("/memory/")).sort()).toEqual(["/memory/a.md", "/memory/b.md"]);
    await mem.delete("/memory/b.md");
    expect(await mem.read("/memory/b.md")).toBeNull();
    expect(await mem.list("/memory/")).toEqual(["/memory/a.md"]);
  });
});

describe("Memory — role is distinct from grounding and state.json (FR-009, acceptance #6)", () => {
  it("MEMORY_ROLE is agent-render-recall, written by the agent, and is NOT grounding", () => {
    expect(MEMORY_ROLE.role).toBe("agent-render-recall");
    expect(MEMORY_ROLE.writtenBy).toBe("agent");
    // The load-bearing invariant: memory is recall, never RAG over the data repo.
    expect(MEMORY_ROLE.memoryIsGrounding).toBe(false);
  });

  it("memoryIsGrounding is permanently false (Principle 5 — memory ≠ grounding)", () => {
    // Typed `false` literal; this asserts the runtime value matches the contract literal.
    const isGrounding: false = MEMORY_ROLE.memoryIsGrounding;
    expect(isGrounding).toBe(false);
  });
});

// ===========================================================================
// TOOLS — §16b.3 / FR-010..FR-015. The AI-SDK tool() shape, the stop-signal
// distinction, and the bounded loop / stop conditions.
// ===========================================================================

describe("Tools — the AI-SDK tool() shape and the stop-signal rule (FR-010, acceptance #9)", () => {
  function fetchTool(): ToolDef<{ url: string }, { body: string }> {
    return {
      name: "fetch-data",
      description: "Fetch a wired data source.",
      inputSchema: fakeSchema as unknown as ToolDef<{ url: string }>["inputSchema"],
      source: "wired",
      async execute(input) {
        return { body: `data-for:${input.url}` };
      },
    };
  }

  it("a tool WITH execute is callable and returns DATA (not a new prompt) — FR-014/Principle 5", async () => {
    const tool = fetchTool();
    // isStopTool operates on the erased ToolDef surface (it reads only `execute`); a typed
    // ToolDef<I,O> is not assignable to ToolDef<unknown> because `execute` is contravariant in I,
    // so widen to the catalog shape (a ToolSet value) before the guard.
    const erased: ToolDef = tool as ToolDef;
    expect(isStopTool(erased)).toBe(false);
    const out = await tool.execute!({ url: "datarepo:jobs.md" });
    expect(out).toEqual({ body: "data-for:datarepo:jobs.md" });
  });

  it("a tool WITHOUT execute is a STOP SIGNAL — isStopTool narrows it (§16b.3)", () => {
    const stop: ToolDef = {
      name: "done",
      inputSchema: fakeSchema,
      source: "plugin",
      // no execute → the model emits the call and the loop ends.
    };
    expect(isStopTool(stop)).toBe(true);
  });

  it("all THREE tool sources can populate a ToolSet keyed by name (acceptance #9, FR-012)", () => {
    const set: ToolSet = {
      "from-plugin": { name: "from-plugin", inputSchema: fakeSchema, source: "plugin" },
      "from-capability": { name: "from-capability", inputSchema: fakeSchema, source: "capability" },
      "from-wired": { name: "from-wired", inputSchema: fakeSchema, source: "wired" },
    };
    expect(Object.keys(set)).toHaveLength(3);
    expect(set["from-plugin"]!.source).toBe("plugin");
    expect(set["from-capability"]!.source).toBe("capability");
    expect(set["from-wired"]!.source).toBe("wired");
  });
});

describe("Tools — the bounded loop budget & stop conditions (FR-010/FR-013, acceptance #7/#8)", () => {
  it("stepCountIs(N) builds the trajectory budget; the default is stepCountIs(20)", () => {
    const c = stepCountIs(5);
    expect(c).toEqual({ kind: "stepCount", n: 5 });
    expect(DEFAULT_STEP_COUNT).toBe(20);
    expect(defaultStopCondition).toEqual({ kind: "stepCount", n: 20 });
  });

  it("hasToolCall(name) and isLoopFinished() build their discriminated stop conditions", () => {
    expect(hasToolCall("submit")).toEqual({ kind: "hasToolCall", name: "submit" });
    expect(isLoopFinished()).toEqual({ kind: "isLoopFinished" });
  });

  it("the StopCondition union is exhaustively discriminable by `kind` (loop terminators)", () => {
    const conds: StopCondition[] = [stepCountIs(3), hasToolCall("x"), isLoopFinished()];
    const kinds = conds.map((c) => c.kind).sort();
    expect(kinds).toEqual(["hasToolCall", "isLoopFinished", "stepCount"]);
  });

  it("a bounded loop simulated against stepCountIs(N) terminates at N — never thrashes (FR-013)", () => {
    // A tiny in-test driver standing in for 007's ToolLoopAgent: it runs steps until the
    // step-count budget is reached. This proves the budget shape is sufficient to cap the loop.
    const budget = stepCountIs(3);
    let steps = 0;
    const cap = budget.kind === "stepCount" ? budget.n : Infinity;
    while (steps < cap) steps++;
    expect(steps).toBe(3);
  });
});

describe("Tools — prepareStep does per-step context engineering under the gate (FR-011)", () => {
  it("prepareStep returns a directive restricting the active tool set / tool choice for the step", () => {
    const prepare: PrepareStep = (ctx: StepContext) => ({
      activeTools: ctx.step === 0 ? ["fetch-data"] : ["submit"],
      toolChoice: ctx.step === 0 ? "auto" : { tool: "submit" },
    });
    const first = prepare({ step: 0 });
    const second = prepare({ step: 1, lastOutput: { partial: true } });
    expect(first.activeTools).toEqual(["fetch-data"]);
    expect(first.toolChoice).toBe("auto");
    expect(second.activeTools).toEqual(["submit"]);
    expect(second.toolChoice).toEqual({ tool: "submit" });
  });
});

// ===========================================================================
// POLICY GATE HOOK — §58 / FR-014, FR-021. Every primitive access clears the
// gate BEFORE execution; a deny DEGRADES (proceeds without the capability),
// attributably, and never crashes / bypasses.
// ===========================================================================

describe("Policy gate hook — every primitive access clears §58 before execution (FR-014)", () => {
  /** A spy gate that records each access and can deny a chosen kind. */
  function makeSpyGate(deny?: (a: PrimitiveAccess) => boolean): {
    gate: PolicyGateHook;
    seen: PrimitiveAccess[];
  } {
    const seen: PrimitiveAccess[] = [];
    const gate: PolicyGateHook = {
      async check(access): Promise<GateDecision> {
        seen.push(access);
        if (deny?.(access)) return { allow: false, reason: `denied:${access.kind}` };
        return { allow: true };
      },
    };
    return { gate, seen };
  }

  it("ALLOW_ALL_GATE clears everything (test/conformance seam, never production)", async () => {
    const tool = await ALLOW_ALL_GATE.check({ kind: "tool", tool: "fetch-data" });
    const skill = await ALLOW_ALL_GATE.check({ kind: "skill", skill: "s", level: 3 });
    const memory = await ALLOW_ALL_GATE.check({ kind: "memory", op: "write", path: "/m" });
    expect(tool.allow && skill.allow && memory.allow).toBe(true);
  });

  it("the gate is consulted for tool, skill (with level), and memory (with op) accesses", async () => {
    const { gate, seen } = makeSpyGate();
    await gate.check({ kind: "tool", tool: "fetch-data" });
    await gate.check({ kind: "skill", skill: "query-postgres", level: 3 });
    await gate.check({ kind: "memory", op: "write", path: "/memory/x.md" });
    expect(seen).toHaveLength(3);
    expect(seen.map((a) => a.kind)).toEqual(["tool", "skill", "memory"]);
    // level-3 bundled-script execution is the gated access (FR-014).
    const skillAccess = seen[1] as Extract<PrimitiveAccess, { kind: "skill" }>;
    expect(skillAccess.level).toBe(3);
  });

  it("a DENY degrades: the loop proceeds WITHOUT the capability, attributably (FR-021, acceptance: gate-denied)", async () => {
    const { gate } = makeSpyGate((a) => a.kind === "tool" && a.tool === "danger");
    // Simulated runner: clear before running; on deny, skip the tool but DO NOT crash.
    async function runToolGated(tool: ToolDef): Promise<{ ran: boolean; reason?: string }> {
      const decision = await gate.check({ kind: "tool", tool: tool.name });
      if (!decision.allow) return { ran: false, reason: decision.reason };
      await tool.execute?.({});
      return { ran: true };
    }
    const danger: ToolDef = {
      name: "danger",
      inputSchema: fakeSchema,
      source: "plugin",
      execute: vi.fn(async () => ({})),
    };
    const result = await runToolGated(danger);
    expect(result.ran).toBe(false);
    expect(result.reason).toBe("denied:tool"); // attributable denial
    expect(danger.execute).not.toHaveBeenCalled(); // never executed past a deny
  });

  it("a level-3 bundled-script execution is gated BEFORE the bytes are opened (FR-014, acceptance #4)", async () => {
    const { gate, seen } = makeSpyGate((a) => a.kind === "skill" && a.level === 3);
    const openSpy = vi.fn(async () => new Uint8Array());
    const script: BundledResource = { path: "run.sh", kind: "script", open: openSpy };
    // Runner routes through the gate first; a deny means open() is never called.
    const decision = await gate.check({ kind: "skill", skill: "s", level: 3 });
    if (decision.allow) await script.open();
    expect(seen).toHaveLength(1);
    expect(decision.allow).toBe(false);
    expect(openSpy).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// GENOPTS — E.3 Listing 12 / FR-002, FR-016. The four agentic fields are
// OPTIONAL and additive; an Agent that ignores them still satisfies the contract.
// ===========================================================================

describe("GenOpts agentic fields are OPTIONAL and additive (FR-002, FR-016, acceptance #1)", () => {
  it("a pure deterministic template-fill render passes NONE of the four fields (acceptance #1)", async () => {
    const agent = makeFakeAgent("pure");
    const opts: GenOpts = {}; // no skills, no memory, no tools, no stopWhen
    const out = await agent.generate({ intent: {} }, opts);
    expect(out.plan.type).toBe("Probe");
    expect("skills" in opts).toBe(false);
    expect("memory" in opts).toBe(false);
    expect("tools" in opts).toBe(false);
    expect("stopWhen" in opts).toBe(false);
  });

  it("all four agentic fields type-check together on GenOpts (E.3 Listing 12 shape)", () => {
    const skill: SkillRef = {
      id: "s",
      manifest: { name: "s", description: "d" },
      async loadBody() {
        return { instructions: "b" };
      },
    };
    const opts: GenOpts = {
      skills: [skill],
      memory: makeFakeMemory(),
      tools: { done: { name: "done", inputSchema: fakeSchema, source: "plugin" } },
      stopWhen: stepCountIs(10),
    };
    expect(opts.skills).toHaveLength(1);
    expect(opts.tools && Object.keys(opts.tools)).toEqual(["done"]);
    expect(opts.stopWhen).toEqual({ kind: "stepCount", n: 10 });
    expect(typeof opts.memory!.read).toBe("function");
  });

  it("a GenOpts carrying the agentic fields still converges on a structured Output (FR-015)", async () => {
    // The fake agent ignores the fields (it is the no-tool path), but the contract must accept
    // them and STILL converge on a typed Output — never free-form markup.
    const agent: AgentProvider = makeFakeAgent("agentic");
    const out: Output = await agent.generate(
      { intent: {} },
      { skills: [], tools: {}, stopWhen: defaultStopCondition },
    );
    expect(typeof out).not.toBe("string");
    expect(out.plan.type).toBe("Probe");
    // sanity: the Output is still constructed via the same makeOutput path (Untrusted brand intact).
    const direct = makeOutput({ plan: out.plan, schema: fakeSchema });
    expect(direct.plan).toBe(out.plan);
  });
});

// ===========================================================================
// SCOPE-BOUNDARY TODOs — behaviours this CONTRACT only declares; the runner that
// EXECUTES them is 007-provider-ai-sdk (CON-001). Recorded so they are visible,
// never silently green.
// ===========================================================================

describe("scope boundary (CON-001): loop EXECUTION lives in 007-provider-ai-sdk", () => {
  it.todo(
    "ToolLoop.run() actually drives call→execute-tools→feed-results→repeat — owned by 007 ToolLoopAgent",
  );
  it("degraded-render behaviour on stopWhen budget exhaustion is now LOCKED (re-audit #9), not open", () => {
    // The §16b.3 NEEDS-CLARIFICATION is resolved: the budget-exhausted loop DEGRADES to the highest
    // affordable tier (never hard-fails mid-render). The concrete rule + its tests live in
    // governance-defaults.test.ts; this asserts the default is the locked one, so the marker is gone.
    expect(resolveExhaustionBehavior()).toBe("degrade-to-affordable");
    expect(defaultBudgetExhaustionBehavior).toBe("degrade-to-affordable");
  });
});
