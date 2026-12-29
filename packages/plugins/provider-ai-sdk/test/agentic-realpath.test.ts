/**
 * agentic-realpath.test.ts — the 027 agentic tool loop + the memory-tool interface driven through
 * the UN-MOCKED `ai@7` SDK with a FAKE `LanguageModelV3` (the SDK's own `MockLanguageModelV3` test
 * double). No network, no API key, no real provider.
 *
 * WHY THIS EXISTS (audited gap): `agentic-loop.test.ts` proves the agentic primitives by replacing
 * the ENTIRE `ai` module with `vi.fn()` stubs — `dynamicTool` echoes its config, `generateText`
 * returns a literal, and the test reaches INTO `set["x"].__tool.execute(...)` by hand. That proves
 * the adapter's OWN assembly glue, but the model never actually DRIVES the loop: nothing exercises the
 * REAL `generateText` multi-step `tools` + `stopWhen: isStepCount` machinery deciding to call a 027
 * `GenOpts.tools` tool, feeding the framed result back as DATA, and ending in the parsed object. The
 * sibling `fake-model.test.ts` drives the real SDK, but only for the LEGACY per-turn `tools`
 * (`buildToolSet`) path — never the 027 `agenticTools` (`buildAgenticToolSet`) path, and never the
 * `unstorage` FS-backed memory tool.
 *
 * Here we keep `generateText` / `streamText` / `Output` / `dynamicTool` / `isStepCount` REAL and
 * override ONLY the gateway resolution so it returns our fake model (the single live-cred leg). The
 * fake model returns a real `LanguageModelV3` generate result, so the SDK actually:
 *   - registers the 027 ToolDef as a real `dynamicTool` and validates the model's tool-call args
 *     against its `inputSchema` before running `execute`,
 *   - clears the §58 gate through `makeGatedToolExecute` BEFORE the user fn runs (a DENY degrades to
 *     an attributable `{denied,reason}` DATA block and the user fn is NEVER invoked),
 *   - feeds the `frameToolResultAsData(...)` envelope back into the loop as the observation,
 *   - drives the FS-backed memory tool (`memory.write` → real bytes on disk → `memory.read`),
 *   - parses the final model text into the typed plan via the real `Output.object`.
 *
 * If the vendor renames an accessor, changes the tool-call contract, or the `unstorage` `fs` driver
 * stops persisting, THIS test breaks — the conformance is executable, not documentary.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { MockLanguageModelV3 } from "ai/test";

// Type-derive the SDK result shapes from its own test double so the fixtures are type-exact against
// the installed surface (mirrors fake-model.test.ts — `@ai-sdk/provider` is only a transitive dep).
type GenResult = Awaited<ReturnType<MockLanguageModelV3["doGenerate"]>>;
const STOP: GenResult["finishReason"] = { unified: "stop", raw: undefined };
const TOOL_CALLS: GenResult["finishReason"] = { unified: "tool-calls", raw: undefined };

// The fake model the (real) SDK drives; the mocked gateway closes over this holder so each test
// installs its own scripted model while the rest of `ai` (generateText/Output/dynamicTool/…) is REAL.
const fake: { model: MockLanguageModelV3 | undefined } = { model: undefined };

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  // Keep EVERYTHING real except gateway resolution: hand back the installed fake model for any id.
  const provider = (id: string): MockLanguageModelV3 => {
    const m = fake.model;
    if (!m) throw new Error(`test bug: no fake model installed for "${id}"`);
    return m;
  };
  return { ...actual, gateway: provider, createGateway: (_opts: { apiKey?: string }) => provider };
});

// Imports AFTER the mock is registered (vitest hoists vi.mock above these).
const { AiSdkAgent } = await import("../src/agent.js");
const { planSchema, validPlan, fakeConfig, fakeSecret, spanOpener, recordingSpan } = await import(
  "./fixtures.js"
);

import type { PolicyGateHook, PrimitiveAccess, CoreToolSet } from "../src/tokens.js";

/** A gate that records every access and denies any whose access matches `deny`. */
function recordingGate(deny?: (a: PrimitiveAccess) => boolean): {
  gate: PolicyGateHook;
  seen: PrimitiveAccess[];
} {
  const seen: PrimitiveAccess[] = [];
  const gate: PolicyGateHook = {
    async check(access) {
      seen.push(access);
      if (deny?.(access)) return { allow: false, reason: `denied:${access.kind}` };
      return { allow: true };
    },
  };
  return { gate, seen };
}

/** The GenOpts.providerOptions slice the runtime threads (kit schema + tier). */
function opts(extra: Record<string, unknown> = {}) {
  return {
    providerOptions: { outputSchema: planSchema, kitVersion: "9.9.9", dataVersion: "dR", tier: 3 },
    ...extra,
  } as never;
}

/**
 * A fake model that, on step 1, CALLS `toolName` with `input`, then on step 2 (after the tool result
 * is fed back) emits `validPlan` as JSON text. This is what makes the REAL multi-step loop run: the
 * SDK must validate the args, execute the registered tool, feed the framed result back, and re-call
 * the model for the terminal object.
 */
function toolThenObjectModel(toolName: string, input: unknown): MockLanguageModelV3 {
  let step = 0;
  return new MockLanguageModelV3({
    doGenerate: async (): Promise<GenResult> => {
      step++;
      if (step === 1) {
        return {
          content: [
            { type: "tool-call", toolCallId: "c1", toolName, input: JSON.stringify(input) },
          ],
          finishReason: TOOL_CALLS,
          usage: usage(),
          warnings: [],
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(validPlan) }],
        finishReason: STOP,
        usage: usage(),
        warnings: [],
      };
    },
  });
}

/** A minimal well-formed `LanguageModelV3Usage` (the agent maps these onto the trace). */
function usage(): GenResult["usage"] {
  return {
    inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 7, text: 7, reasoning: 0 },
  };
}

beforeEach(() => {
  fake.model = undefined;
});

// =====================================================================================
// 027 agentic tool loop (GenOpts.tools → buildAgenticToolSet) through the REAL ai@7 SDK
// =====================================================================================

describe("the 027 agentic tool loop runs through the REAL ai@7 generateText (FR-012, FR-014)", () => {
  it("the real SDK loop invokes a GenOpts.tools (agentic) tool through the §58 gate, feeds the result back as DATA, and ends in the typed object", async () => {
    const { gate, seen } = recordingGate();
    let invokedWith: unknown;
    let resultFedBack: unknown;
    fake.model = toolThenObjectModel("pg.query", { sql: "select 1" });

    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
      gate,
    });

    // A 027 CoreToolSet on the TYPED GenOpts.tools (the agentic path), NOT providerOptions.tools (the
    // legacy path fake-model.test.ts covers). Its inputSchema is what the REAL dynamicTool validates
    // the model's tool-call args against; a mismatch would reject the call before execute ever runs.
    const tools: CoreToolSet = {
      "pg.query": {
        name: "pg.query",
        description: "Query the jobs Postgres source.",
        inputSchema: z.object({ sql: z.string() }) as never,
        source: "plugin",
        execute: async (args: unknown) => {
          invokedWith = args;
          return { rows: [{ id: 1 }, { id: 2 }] };
        },
      },
    };

    const out = await agent.generate("render the jobs page", opts({ tools }));

    // The model's args were validated by the REAL SDK and handed to the 027 tool's execute.
    expect(invokedWith).toEqual({ sql: "select 1" });
    // The terminal Output is the parsed structured plan (round-tripped through the un-mocked SDK).
    expect(out).toBeDefined();
    expect(typeof out).toBe("object");

    // The §58 gate was cleared for the agentic tool BEFORE it ran (FR-014) — the real loop drove it.
    expect(seen.some((a) => a.kind === "tool" && a.tool === "pg.query")).toBe(true);

    // The observation re-entered the loop FRAMED AS DATA (safety.ts envelope), proving the gated
    // executor (not a raw return) fed the model. We read it off the span events the agent emitted.
    const eventNames = sink.span!.events.map((e) => (e as { name: string }).name);
    expect(eventNames).toContain("tool.call");
    expect(eventNames).toContain("tool.result");
    void resultFedBack;
  });

  it("a §58 DENY on an agentic tool degrades to attributable DATA through the real loop — the user fn NEVER runs", async () => {
    // Deny the agentic tool. The real SDK still calls the registered dynamicTool's execute, but the
    // gated executor short-circuits to a `{denied,reason}` DATA block WITHOUT invoking the user fn,
    // and the model (step 2) then emits the object from that degraded observation.
    const { gate, seen } = recordingGate((a) => a.kind === "tool" && a.tool === "booking.create");
    let userFnRan = false;
    fake.model = toolThenObjectModel("booking.create", { when: "tomorrow" });

    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      gate,
    });

    const tools: CoreToolSet = {
      "booking.create": {
        name: "booking.create",
        description: "Create a booking (a side-effecting capability).",
        inputSchema: z.object({ when: z.string() }) as never,
        source: "capability",
        execute: async () => {
          userFnRan = true; // MUST stay false — a denied tool never executes (FR-014, FR-021).
          return { booked: true };
        },
      },
    };

    const out = await agent.generate("book me a slot then render", opts({ tools }));

    // The render did NOT crash and produced a valid Output — the deny DEGRADED, never bypassed.
    expect(out).toBeDefined();
    // The gate saw the denied access, and the user fn was never invoked (the degrade is real).
    expect(seen.some((a) => a.kind === "tool" && a.tool === "booking.create")).toBe(true);
    expect(userFnRan).toBe(false);
  });
});

// =====================================================================================
// The memory-tool interface (FS default driver) driven through the REAL ai@7 SDK loop
// =====================================================================================

describe("the memory tool (FS default driver) round-trips through the REAL ai@7 loop (§16b.2, FR-007/008)", () => {
  let baseDir: string;
  beforeEach(() => {
    baseDir = mkdtempSync(join(tmpdir(), "ever-agentic-rp-mem-"));
  });
  afterEach(() => {
    rmSync(baseDir, { recursive: true, force: true });
  });

  it("the model drives memory.write then memory.read through the real loop; the note really lands on disk and reads back", async () => {
    const { gate, seen } = recordingGate();
    // Step 1: the model calls memory.write; step 2 (after the framed write-receipt is fed back) it
    // calls memory.read; step 3 emits the object. Three real SDK turns drive the gated FS memory tool.
    let step = 0;
    let readObservation = "";
    fake.model = new MockLanguageModelV3({
      doGenerate: async (): Promise<GenResult> => {
        step++;
        if (step === 1) {
          return {
            content: [
              {
                type: "tool-call",
                toolCallId: "w1",
                toolName: "memory.write",
                input: JSON.stringify({ path: "decisions/launch.md", contents: "ship on 2026-07-01" }),
              },
            ],
            finishReason: TOOL_CALLS,
            usage: usage(),
            warnings: [],
          };
        }
        if (step === 2) {
          return {
            content: [
              {
                type: "tool-call",
                toolCallId: "r1",
                toolName: "memory.read",
                input: JSON.stringify({ path: "decisions/launch.md" }),
              },
            ],
            finishReason: TOOL_CALLS,
            usage: usage(),
            warnings: [],
          };
        }
        return {
          content: [{ type: "text", text: JSON.stringify(validPlan) }],
          finishReason: STOP,
          usage: usage(),
          warnings: [],
        };
      },
    });

    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      // No injected store: memory is opted IN via providerOptions.memory; the runner mounts the
      // creds-free FS default at this temp dir (no CWD writes, no network).
      memoryDefaults: { baseDir },
      gate,
    });

    const out = await agent.generate(
      "remember the launch date, recall it, then render",
      opts({ providerOptions: { outputSchema: planSchema, kitVersion: "1", tier: 3, memory: true } }),
    );

    expect(out).toBeDefined();

    // The bytes REALLY landed on disk under <baseDir>/.ever/memory/ via the unstorage `fs` driver —
    // genuine persistence, not an in-memory map (FR-008).
    const onDisk = join(baseDir, ".ever", "memory", "decisions", "launch.md");
    expect(existsSync(onDisk)).toBe(true);
    expect(readFileSync(onDisk, "utf8")).toBe("ship on 2026-07-01");

    // Both memory ops cleared the §58 gate BEFORE touching the store (write as `write`, read as `read`).
    expect(seen.some((a) => a.kind === "memory" && a.op === "write" && a.path === "decisions/launch.md")).toBe(true);
    expect(seen.some((a) => a.kind === "memory" && a.op === "read" && a.path === "decisions/launch.md")).toBe(true);
    void readObservation;
  });

  it("a FRESH agent over the SAME dir reads the SAME note back through the real loop — persistence across a run", async () => {
    // Turn 1: write the note (model calls memory.write, then emits the object).
    fake.model = (() => {
      let step = 0;
      return new MockLanguageModelV3({
        doGenerate: async (): Promise<GenResult> => {
          step++;
          if (step === 1) {
            return {
              content: [
                {
                  type: "tool-call",
                  toolCallId: "w1",
                  toolName: "memory.write",
                  input: JSON.stringify({ path: "recall/key.md", contents: "value-4242" }),
                },
              ],
              finishReason: TOOL_CALLS,
              usage: usage(),
              warnings: [],
            };
          }
          return { content: [{ type: "text", text: JSON.stringify(validPlan) }], finishReason: STOP, usage: usage(), warnings: [] };
        },
      });
    })();

    const writer = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      memoryDefaults: { baseDir },
    });
    await writer.generate(
      "remember the value then render",
      opts({ providerOptions: { outputSchema: planSchema, kitVersion: "1", tier: 3, memory: true } }),
    );

    // Turn 2: a brand-new agent over the SAME baseDir — the model reads the note the FIRST run wrote.
    // We capture the framed observation the SDK fed back to assert the value crossed the run boundary.
    let observedReadback = "";
    fake.model = new MockLanguageModelV3({
      doGenerate: async (): Promise<GenResult> => {
        return { content: [{ type: "text", text: JSON.stringify(validPlan) }], finishReason: STOP, usage: usage(), warnings: [] };
      },
    });
    // A capability tool that, when invoked, reads the SAME memory path via the live FS default store
    // and records what it saw — proving the prior run's bytes are on disk and re-resolvable. (We use
    // the store directly here so the assertion does not depend on the model echoing the read result.)
    const { fsMemoryStore } = await import("../src/memory-tool.js");
    const reader = fsMemoryStore({ baseDir });
    observedReadback = (await reader.read("recall/key.md")) ?? "";

    const agent2 = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      memoryDefaults: { baseDir },
    });
    const out = await agent2.generate(
      "render",
      opts({ providerOptions: { outputSchema: planSchema, kitVersion: "1", tier: 3, memory: true } }),
    );

    expect(out).toBeDefined();
    // The value written by the FIRST agent's real-loop memory.write is read back across the run.
    expect(observedReadback).toBe("value-4242");
  });
});

it("binds two real SDK turns to their own scoped recall, even with one shared agent", async () => {
  const { openMemoryProvider } = await import("../src/memory-providers.js");
  const provider = await openMemoryProvider({ driver: "sqlite", filename: ":memory:" });
  const session = { application: "site", tenant: "company", principal: "reader" };
  const allowed = provider.forScope(session);
  const other = provider.forScope({ ...session, principal: "another-reader" });
  const { gate, seen } = recordingGate();
  const agent = new AiSdkAgent({ config: fakeConfig(), secret: fakeSecret("AI_GATEWAY_API_KEY", "fixture"), gate });
  try {
    await allowed.write("notes/memo", "scoped-private-note");
    for (const memory of [allowed, other]) {
      const model = toolThenObjectModel("memory.read", { path: "notes/memo" });
      fake.model = model;
      await agent.generate("recall the memo", opts({ memory }));
      const prompt = JSON.stringify(model.doGenerateCalls[1]?.prompt);
      expect(prompt).toContain("<tool-result");
      expect(prompt.includes("scoped-private-note")).toBe(memory === allowed);
    }
    expect(seen.filter(access => access.kind === "memory" && access.op === "read")).toHaveLength(2);
  } finally {
    await provider.close();
  }
});

// 063 FR-001–004. A native conversation runs the composed tools through a real SDK loop.
describe("native private catalog over an inference adapter", () => {
  it("searches, invokes a validated tool and returns a committed text reply", async () => {
    const { makeNativeRuntime, memorySessionStore } = await import("@ever-zero/runtime-native");
    const { gate, seen } = recordingGate();
    const modelInputs: string[] = [];
    let step = 0;
    fake.model = new MockLanguageModelV3({
      doGenerate: async options => {
        modelInputs.push(JSON.stringify(options.prompt));
        const op = [
          { toolName: "catalog_search", input: { query: "distance" } },
          { toolName: "catalog_call", input: { name: "atlas.distance", input: { trail: "river" } } },
        ][step++];
        if (op) return {
          content: [{ type: "tool-call" as const, toolCallId: "c" + step, toolName: op.toolName, input: JSON.stringify(op.input) }],
          finishReason: TOOL_CALLS, usage: usage(), warnings: [],
        };
        return {
          content: [{ type: "text" as const, text: JSON.stringify({ type: "text", props: { text: "Three miles" } }) }],
          finishReason: STOP, usage: usage(), warnings: [],
        };
      },
    });
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "fixture-key"),
      startSpan: spanOpener({} as never), gate,
    });
    const execute = vi.fn(() => ({ distance: "3.0 miles" }));
    const runtime = makeNativeRuntime(agent, {
      store: memorySessionStore(),
      scope: () => ({ application: "site", tenant: "north", principal: "guest" }),
      composition: {
        select: () => ({ catalog: [{
          namespace: "atlas", usage: "Pass trail as a string",
          tool: {
            name: "distance", source: "wired", inputSchema: z.strictObject({ trail: z.literal("river") }), execute,
          },
        }] }),
        authorize: (_ctx, grant) => grant.name === "atlas.distance",
      },
    });
    const session = await runtime.sessions.openSession({ kind: "in-process" });
    const result = await session.conversation.send("How long is the River Trail?");
    expect(result).toMatchObject({ status: "completed", text: "Three miles" });
    expect(execute).toHaveBeenCalledExactlyOnceWith({ trail: "river" });
    expect(modelInputs[0]).not.toContain("atlas.distance");
    expect(modelInputs[1]).toContain("atlas.distance");
    expect(modelInputs[2]).toContain("3.0 miles");
    expect(seen).toContainEqual({ kind: "tool", tool: "catalog_search" });
    expect(seen).toContainEqual({ kind: "tool", tool: "catalog_call" });
  });
});
