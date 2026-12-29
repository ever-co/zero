/**
 * agentic-loop.test.ts — the v2 render-time agentic primitives the runner executes
 * (027-agentic-primitives §16b): the budgeted tool loop (driven via `generateText`/`streamText` +
 * `stopWhen`, the same loop ai@7's `ToolLoopAgent` class wraps) surfacing Skills + Memory + Tools from
 * GenOpts, bounded by `stopWhen`, shaped by `prepareStep`, every access gated (§58).
 *
 * We assert the public, vendor-free behavior:
 *   - stopWhen mapping: core StopCondition → the v7 stop condition (isStepCount/hasToolCall/...);
 *   - the three tool sources (plugin/capability/wired) all join the loop, each GATE-checked;
 *   - a gate DENY degrades (the model gets an attributable denial as DATA, never a crash/bypass);
 *   - memory is the memory-tool interface backed by an unstorage-style driver, write-then-read
 *     recalls across "sessions"; every memory op clears the gate;
 *   - skills disclose only level-1 metadata in the prompt; activation/execution clear the gate.
 *
 * The `ai` module is mocked: NO network, NO real LLM.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
const { toAiStopWhen, stopAfter, buildAgenticToolSet, buildToolSet } = await import("../src/tool-loop.js");
const { unstorageMemoryStore, buildMemoryTools } = await import("../src/memory-tool.js");
const { frameSkillsForPrompt, skillMetadata, activateSkill, openBundled } = await import(
  "../src/skills-loader.js"
);
const { planSchema, validPlan, fakeConfig, fakeSecret } = await import("./fixtures.js");

import type { PolicyGateHook, PrimitiveAccess, SkillRef, CoreToolSet } from "../src/tokens.js";
import type { LoopEvent } from "../src/tool-loop.js";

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

/** A gate that records every access and denies any whose `tool`/`skill`/`path` matches `deny`. */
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

describe("toAiStopWhen — core StopCondition → v7 (§16b.3, §9.1)", () => {
  it("maps stepCount / hasToolCall / isLoopFinished, and defaults when unset (FR-013)", () => {
    expect(toAiStopWhen({ kind: "stepCount", n: 8 })).toMatchObject({ __stop: "stepCount", n: 8 });
    expect(toAiStopWhen({ kind: "hasToolCall", name: "pg.query" })).toMatchObject({
      __stop: "hasToolCall",
      name: "pg.query",
    });
    expect(toAiStopWhen({ kind: "isLoopFinished" })).toMatchObject({ __stop: "isLoopFinished" });
    // No budget set → the loop still falls back to a step cap so it can never thrash (NFR-005).
    expect(toAiStopWhen(undefined)).toMatchObject({ __stop: "stepCount" });
  });

  it("guards a non-finite / non-positive stepCount with the bounded fallback (NFR-005)", () => {
    // A hand-built condition with a bad n must NOT leave the loop unbounded → falls back to a cap.
    expect(toAiStopWhen({ kind: "stepCount", n: Number.POSITIVE_INFINITY }, 5)).toMatchObject({
      __stop: "stepCount",
      n: 5,
    });
    expect(toAiStopWhen({ kind: "stepCount", n: -3 }, 5)).toMatchObject({ __stop: "stepCount", n: 5 });
    expect(toAiStopWhen({ kind: "stepCount", n: 0.2 }, 5)).toMatchObject({ __stop: "stepCount", n: 5 });
    expect(stopAfter(0)).toMatchObject({ __stop: "stepCount", n: 8 });
    // A finite positive float is truncated to an integer step cap.
    expect(toAiStopWhen({ kind: "stepCount", n: 4.9 })).toMatchObject({ __stop: "stepCount", n: 4 });
  });

  it("stopAfter(n) builds a step-count stop condition; defaults to the loop cap when unset", () => {
    expect(stopAfter(3)).toMatchObject({ __stop: "stepCount", n: 3 });
    expect(stopAfter()).toMatchObject({ __stop: "stepCount" });
  });
});

describe("buildAgenticToolSet — three sources, each gated (FR-012, FR-014)", () => {
  it("registers plugin/capability/wired tools; a denied tool degrades to attributable DATA", async () => {
    const events: LoopEvent[] = [];
    const { gate, seen } = recordingGate((a) => a.kind === "tool" && a.tool === "booking.create");
    const tools: CoreToolSet = {
      "pg.query": { name: "pg.query", inputSchema: planSchema as never, source: "plugin", execute: async () => ({ rows: 1 }) },
      "booking.create": { name: "booking.create", inputSchema: planSchema as never, source: "capability", execute: async () => ({ booked: true }) },
      "cms.fetch": { name: "cms.fetch", inputSchema: planSchema as never, source: "wired", execute: async () => ({ doc: "x" }) },
    };
    const set = buildAgenticToolSet(tools, (e) => events.push(e), gate);
    expect(Object.keys(set).sort()).toEqual(["booking.create", "cms.fetch", "pg.query"]);

    // An allowed tool runs and frames the result as DATA.
    const allowed = (set["pg.query"] as { __tool: { execute: (a: unknown) => Promise<string> } }).__tool;
    const okResult = await allowed.execute({ q: "select 1" });
    expect(okResult).toContain("<tool-result");
    expect(okResult).toContain("rows");

    // A DENIED tool degrades: an attributable denial as DATA, never throwing, never bypassing.
    const denied = (set["booking.create"] as { __tool: { execute: (a: unknown) => Promise<string> } }).__tool;
    const denyResult = await denied.execute({ when: "tomorrow" });
    expect(denyResult).toContain("denied");
    expect(seen.some((a) => a.kind === "tool" && a.tool === "booking.create")).toBe(true);
  });

  it("returns {} for an undefined tool set (FR-002 baseline — zero cost)", () => {
    const set = buildAgenticToolSet(undefined, () => {}, recordingGate().gate);
    expect(set).toEqual({});
  });
});

describe("Memory — the memory-tool interface backed by an unstorage driver (§16b.2)", () => {
  it("write-then-read recalls across a NEW session/runtime via the same driver (FR-007, FR-008)", async () => {
    const driver = memoryDriver();
    // Session A writes.
    const memA = unstorageMemoryStore(driver);
    await memA.write("decisions/ab-hero.md", "Variant B won the hero A/B on 2026-06-01.");
    // Session B (a fresh store over the SAME bytes) reads — persistence across sessions.
    const memB = unstorageMemoryStore(driver);
    expect(await memB.read("decisions/ab-hero.md")).toContain("Variant B won");
    expect(await memB.list("decisions")).toContain("decisions:ab-hero.md");
    await memB.delete("decisions/ab-hero.md");
    expect(await memB.read("decisions/ab-hero.md")).toBeNull();
  });

  it("every memory op clears the gate; a deny degrades; results re-enter as DATA (FR-014, Principle 5)", async () => {
    const events: LoopEvent[] = [];
    const driver = memoryDriver();
    const mem = unstorageMemoryStore(driver);
    const { gate, seen } = recordingGate((a) => a.kind === "memory" && a.op === "write");
    const tools = buildMemoryTools(mem, gate, (e) => events.push(e));
    const write = (tools["memory.write"] as { __tool: { execute: (a: unknown) => Promise<string> } }).__tool;
    // Write is DENIED → degrade (attributable DATA), the store is NOT touched.
    const out = await write.execute({ path: "notes/x.md", contents: "hi" });
    expect(out).toContain("denied");
    expect(await mem.read("notes/x.md")).toBeNull();
    expect(seen.some((a) => a.kind === "memory" && a.op === "write")).toBe(true);
  });

  it("returns {} when memory is not enabled (FR-002 baseline)", () => {
    expect(buildMemoryTools(undefined, recordingGate().gate, () => {})).toEqual({});
  });
});

describe("Skills — three-level progressive disclosure (§16b.1)", () => {
  function fakeSkill(): SkillRef {
    return {
      id: "query-postgres",
      manifest: {
        name: "query-postgres",
        description: "Query a Postgres source and understand its schema before rendering.",
      },
      async loadBody() {
        return {
          instructions: "# Query Postgres\nRead schema-notes then introspect.",
          bundled: [
            {
              path: "scripts/introspect.ts",
              kind: "script" as const,
              async open() {
                return new TextEncoder().encode("export const x = 1;");
              },
            },
          ],
        };
      },
    };
  }

  it("level 1: ONLY name+description enter the prompt; the body is absent (FR-005)", () => {
    const skills = [fakeSkill()];
    const meta = skillMetadata(skills);
    expect(meta).toEqual([
      { id: "query-postgres", name: "query-postgres", description: skills[0]!.manifest.description },
    ]);
    const fragment = frameSkillsForPrompt(skills);
    expect(fragment).toContain("query-postgres");
    expect(fragment).not.toContain("# Query Postgres"); // the BODY is NOT in the prompt yet
    expect(frameSkillsForPrompt([])).toBe(""); // baseline: no skills → nothing in the prompt
  });

  it("level 2 activation + level 3 execution clear the gate; a deny degrades (FR-014, FR-021)", async () => {
    const skill = fakeSkill();
    const { gate, seen } = recordingGate();
    const activated = await activateSkill(skill, gate);
    expect(activated.ok).toBe(true);
    if (activated.ok) {
      expect(activated.body.instructions).toContain("# Query Postgres");
      const script = activated.body.bundled!.find((b) => b.kind === "script")!;
      const opened = await openBundled(skill.id, script, gate);
      expect(opened.ok).toBe(true);
    }
    // The gate saw a level-2 (activation) AND a level-3 (execution) skill access.
    expect(seen.some((a) => a.kind === "skill" && a.level === 2)).toBe(true);
    expect(seen.some((a) => a.kind === "skill" && a.level === 3)).toBe(true);

    // A denied activation degrades attributably (proceeds without the skill, never crashes).
    const denyGate = recordingGate((a) => a.kind === "skill").gate;
    const denied = await activateSkill(skill, denyGate);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.reason).toBeTruthy();
  });

  it("openBundled DEGRADES (ok:false + attributable reason) when the level-3 gate DENIES", async () => {
    const skill = fakeSkill();
    // First activate with an allowing gate so we have a bundled script to open.
    const activated = await activateSkill(skill, recordingGate().gate);
    expect(activated.ok).toBe(true);
    if (!activated.ok) return;
    const script = activated.body.bundled!.find((b) => b.kind === "script")!;
    // Now open it through a gate that DENIES every skill access (level-3 execution denied).
    const denyGate = recordingGate((a) => a.kind === "skill").gate;
    const opened = await openBundled(skill.id, script, denyGate);
    expect(opened.ok).toBe(false);
    if (!opened.ok) expect(opened.reason).toBeTruthy(); // attributable denial reason
  });

  it("openBundled uses the FALLBACK reason when the gate denies WITHOUT a reason", async () => {
    const skill = fakeSkill();
    const activated = await activateSkill(skill, recordingGate().gate);
    expect(activated.ok).toBe(true);
    if (!activated.ok) return;
    const script = activated.body.bundled!.find((b) => b.kind === "script")!;
    // A gate that denies with NO reason → gateReason falls back to the constructed message.
    const bareDenyGate: PolicyGateHook = { async check() { return { allow: false }; } };
    const opened = await openBundled(skill.id, script, bareDenyGate);
    expect(opened.ok).toBe(false);
    if (!opened.ok) {
      expect(opened.reason).toContain(skill.id);
      expect(opened.reason).toContain("execution denied");
    }
  });
});

describe("agent.generate — the full agentic render ending in a structured Output (§16b)", () => {
  it("surfaces skills+memory+tools+stopWhen; level-1 skill metadata in the prompt; gated tools", async () => {
    const { gate, seen } = recordingGate();
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      gate,
    });

    const skill: SkillRef = {
      id: "seo-audit",
      manifest: { name: "seo-audit", description: "Audit SEO before rendering content pages." },
      async loadBody() {
        return { instructions: "# SEO Audit body" };
      },
    };
    const tools: CoreToolSet = {
      "pg.query": { name: "pg.query", inputSchema: planSchema as never, source: "plugin", execute: async () => ({ rows: 3 }) },
    };
    const driver = memoryDriver();
    const memory = unstorageMemoryStore(driver);

    let seenPrompt = "";
    let seenStop: unknown;
    let seenToolKeys: string[] = [];
    generateText.mockImplementation(async (o: { prompt: string; stopWhen: unknown; tools: Record<string, { __tool: { execute: (a: unknown) => Promise<unknown> } }> }) => {
      seenPrompt = o.prompt;
      seenStop = o.stopWhen;
      seenToolKeys = Object.keys(o.tools);
      // The model "calls" the declared plugin tool (gate-checked) before emitting the object.
      await o.tools["pg.query"]!.__tool.execute({ q: "select 1" });
      return { experimental_output: validPlan, usage: { inputTokens: 3, outputTokens: 4 } };
    });

    const out = await agent.generate("render the jobs page", opts({
      skills: [skill],
      memory,
      tools,
      stopWhen: { kind: "stepCount", n: 5 },
    }));

    expect(out).toBeDefined();
    // Level-1 skill metadata is in the prompt; the body is NOT (progressive disclosure, FR-005).
    expect(seenPrompt).toContain("seo-audit");
    expect(seenPrompt).not.toContain("# SEO Audit body");
    // The trajectory budget was applied (isStepCount(5)) (FR-013, §9.1).
    expect(seenStop).toMatchObject({ __stop: "stepCount", n: 5 });
    // The loop tool set unions the agentic tool + the five memory tools (memory enabled).
    expect(seenToolKeys).toContain("pg.query");
    expect(seenToolKeys).toContain("memory.read");
    expect(seenToolKeys).toContain("memory.write");
    // The plugin tool's execution cleared the §58 gate (FR-014).
    expect(seen.some((a) => a.kind === "tool" && a.tool === "pg.query")).toBe(true);
  });

  it("baseline: generate(prompt, {}) loads no skill, touches no memory, makes no tool call (FR-002)", async () => {
    const { gate, seen } = recordingGate();
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      gate,
    });
    let toolKeys: string[] = [];
    let prompt = "";
    generateText.mockImplementation(async (o: { prompt: string; tools: Record<string, unknown> }) => {
      toolKeys = Object.keys(o.tools);
      prompt = o.prompt;
      return { experimental_output: validPlan };
    });

    await agent.generate("render", opts());
    expect(toolKeys).toEqual([]); // no agentic tools, no memory tools
    expect(prompt).not.toContain("<available-skills>"); // no skills disclosed
    expect(seen.length).toBe(0); // the gate was never consulted — nothing to gate
  });
});

describe("agent.generate — memory FS-default mounts when enabled WITHOUT an injected store (re-audit #1)", () => {
  let baseDir: string;
  beforeEach(() => {
    baseDir = mkdtempSync(join(tmpdir(), "ever-agent-mem-"));
  });
  afterEach(() => {
    rmSync(baseDir, { recursive: true, force: true });
  });

  it("a memory-enabled turn with NO injected store persists a note to the FS default and reads it back", async () => {
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      // The host pins the FS-default location to a temp dir (creds-free, no network, no CWD writes).
      memoryDefaults: { baseDir },
    });

    let seenToolKeys: string[] = [];
    let readBack = "";
    generateText.mockImplementation(async (o: { tools: Record<string, { __tool: { execute: (a: unknown) => Promise<string> } }> }) => {
      seenToolKeys = Object.keys(o.tools);
      // The model drives the memory tool: write a note, then read it back IN THE SAME TURN. With the
      // bug, `turn.memory` is undefined → buildMemoryTools collapses to {} → no memory.* tool exists
      // and this throws; with the fix the FS default is mounted and the write+read persist.
      await o.tools["memory.write"]!.__tool.execute({ path: "decisions/launch.md", contents: "ship on 2026-07-01" });
      readBack = await o.tools["memory.read"]!.__tool.execute({ path: "decisions/launch.md" });
      return { experimental_output: validPlan, usage: { inputTokens: 1, outputTokens: 1 } };
    });

    // NO `memory` store injected — memory is opted IN purely via `providerOptions.memory: true`.
    const out = await agent.generate(
      "remember the launch date then render",
      opts({ providerOptions: { outputSchema: planSchema, kitVersion: "1", tier: 3, memory: true } }),
    );

    expect(out).toBeDefined();
    // The five memory tools were mounted from the FS DEFAULT (no injected store).
    expect(seenToolKeys).toContain("memory.write");
    expect(seenToolKeys).toContain("memory.read");
    // The note was persisted + read back (the value survived the write→read in the FS default store).
    expect(readBack).toContain("ship on 2026-07-01");
    // The bytes really landed on disk under <baseDir>/.ever/memory/ (genuine persistence, FR-008).
    expect(existsSync(join(baseDir, ".ever", "memory", "decisions", "launch.md"))).toBe(true);

    // A FRESH agent over the SAME dir reads the SAME note back — persistence across a session/run.
    let crossSession = "";
    const agent2 = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      memoryDefaults: { baseDir },
    });
    generateText.mockImplementation(async (o: { tools: Record<string, { __tool: { execute: (a: unknown) => Promise<string> } }> }) => {
      crossSession = await o.tools["memory.read"]!.__tool.execute({ path: "decisions/launch.md" });
      return { experimental_output: validPlan };
    });
    await agent2.generate(
      "recall the launch date",
      opts({ providerOptions: { outputSchema: planSchema, kitVersion: "1", tier: 3, memory: true } }),
    );
    expect(crossSession).toContain("ship on 2026-07-01");
  });

  it("memory stays OFF by default (no flag, no store) — buildMemoryTools collapses to {} (FR-002)", async () => {
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      memoryDefaults: { baseDir },
    });
    let toolKeys: string[] = [];
    generateText.mockImplementation(async (o: { tools: Record<string, unknown> }) => {
      toolKeys = Object.keys(o.tools);
      return { experimental_output: validPlan };
    });
    // No `memory: true` flag and no injected store → zero memory tools (the FS default is NOT mounted).
    await agent.generate("render", opts());
    expect(toolKeys.filter((k) => k.startsWith("memory."))).toEqual([]);
  });
});
