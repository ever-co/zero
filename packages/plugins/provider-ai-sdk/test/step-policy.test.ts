/** 063 FR-006–009. Run the installed SDK against local models. */
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";
import { AiSdkAgent, type AgentDeps } from "../src/agent.js";
import { modelData } from "../src/model-window.js";
import { fakeConfig, fakeSecret, planSchema, validPlan } from "./fixtures.js";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};
const stop = { unified: "stop" as const, raw: undefined };
const result = (plan: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(plan) }], finishReason: stop, usage, warnings: [],
});
function route(byId: Record<string, MockLanguageModelV4>, modelWindow?: AgentDeps["modelWindow"], chain = ["default"]) {
  return new AiSdkAgent({
    config: fakeConfig(),
    secret: fakeSecret("AI_GATEWAY_API_KEY", "fixture"),
    ...(modelWindow && { modelWindow }),
    gatewayFactory: () => ({ chain, model: id => {
      if (!byId[id]) throw new Error("Unconfigured model");
      return byId[id];
    } }),
    gate: { async check(access) { return { allow: access.kind !== "skill" || access.skill !== "blocked" }; } },
    cacheOptions: preference => ({ test: { cache: preference } }),
  });
}

it("pins the receiving model in both modes and fails closed on a missing route", async () => {
  const other = new MockLanguageModelV4({ doGenerate: async () => result(validPlan) });
  const primary = new MockLanguageModelV4({
    doGenerate: async () => result(validPlan),
    doStream: async () => ({
      stream: simulateReadableStream({ chunks: [
        { type: "text-start" as const, id: "p" },
        { type: "text-delta" as const, id: "p", delta: JSON.stringify(validPlan) },
        { type: "text-end" as const, id: "p" },
        { type: "finish" as const, finishReason: stop, usage },
      ] }),
    }),
  });
  const agent = route({ default: other, "private/local": primary });
  const opts = { providerOptions: { outputSchema: planSchema }, model: { provider: "private", model: "local" } };
  await agent.generate("question", opts);
  const planned = vi.fn(() => ({ reasoning: "low" as const }));
  const events = [];
  for await (const event of agent.stream("question", { ...opts, planStep: planned })) events.push(event.kind);
  expect(events.at(-1)).toBe("final");
  expect(planned).toHaveBeenCalledOnce();
  await expect(agent.generate("question", { ...opts, model: "missing" })).rejects.toThrow();
  expect(primary.doGenerateCalls).toHaveLength(1);
  expect(primary.doStreamCalls).toHaveLength(1);
  expect(other.doGenerateCalls).toHaveLength(0);
});

it("routes each call, gates skill visibility and trims whole tool exchanges without altering the receipt", async () => {
  const answer = new MockLanguageModelV4({ doGenerate: async () =>
    result({ type: "text", props: { text: "done" } }) });
  let count = 0;
  const search = new MockLanguageModelV4({ doGenerate: async () => {
    const id = "tool-" + count++;
    return {
      content: [{ type: "tool-call" as const, toolName: "catalog_search", toolCallId: id,
        input: JSON.stringify(id === "tool-0" ? { query: "maps.", limit: 1 } : { query: "weather" }) }],
      finishReason: { unified: "tool-calls" as const, raw: undefined }, usage, warnings: [],
    };
  } });
  const measured: [string, string][] = [];
  const agent = route({ default: search, private: answer }, id => ({
    capacityTokens: 4096, outputTokens: id === "private" ? 80 : 200,
    count(input) { measured.push([id, input]); return 131; },
  }));
  const calls: number[] = [];
  const runtime = makeNativeRuntime(agent, {
    scope: () => ({ application: "desk", tenant: "north", principal: "guest" }),
    store: memorySessionStore(),
    composition: {
      select: () => ({
        catalog: ["distance", "weather"].map(name => ({
          namespace: "maps", usage: "Location by name",
          tool: { name, source: "wired" as const, inputSchema: z.object({}), execute: () => "unused" },
        })),
        skills: ["directions", "blocked"].map(id => ({
          id, manifest: { name: id, description: id + "-instructions" },
          async loadBody() { throw new Error("Not requested"); },
        })),
      }),
      authorize: () => true,
      async planStep(ctx, step) {
        expect(ctx.scope.tenant).toBe("north");
        expect(Object.keys(step).sort()).toEqual(["contextBytes", "step", "toolSteps"]);
        expect(step.contextBytes).toBeGreaterThan(0);
        calls.push(step.toolSteps);
        return {
          skills: step.step === 0 ? ["directions", "blocked"] : [],
          namespaces: ["maps"], maxTokens: 140, reasoning: "low", cache: "avoid",
          ...(step.step === 2 && { model: "private", keepToolSteps: 1 }),
        };
      },
    },
  });
  const { conversation } = await runtime.sessions.openSession({ kind: "in-process" });
  const key = { idempotencyKey: "step-plan" };
  const reply = await conversation.send("Check the trail", key);
  expect(reply).toMatchObject({ status: "completed", text: "done" });
  expect(await conversation.send("Check the trail", key)).toEqual(reply);
  expect(calls).toEqual([0, 1, 2]);
  expect(search.doGenerateCalls).toHaveLength(2);
  const [first, second] = search.doGenerateCalls;
  expect(first).toMatchObject({ maxOutputTokens: 140, reasoning: "low", providerOptions: { test: { cache: "avoid" } } });
  expect(JSON.stringify(first!.prompt)).toContain("directions-instructions");
  expect(JSON.stringify(first!.prompt)).not.toContain("blocked-instructions");
  expect(JSON.stringify(second!.prompt)).not.toContain("directions-instructions");
  expect(JSON.stringify(second!.prompt)).toContain("maps.distance");
  expect(JSON.stringify(second!.prompt)).not.toContain("maps.weather");
  expect(answer.doGenerateCalls).toHaveLength(1);
  expect(measured.map(([id]) => id)).toEqual(["default", "default", "private"]);
  expect(measured[0]![1]).toContain("catalog_search");
  expect(measured[0]![1]).toContain("responseFormat");
  expect(measured[0]![1]).not.toContain("providerOptions");
  expect(measured[2]![1]).toContain("maps.weather");
  expect(measured[2]![1]).not.toContain("maps.distance");
  expect(answer.doGenerateCalls[0]?.maxOutputTokens).toBe(80);
  const last = JSON.stringify(answer.doGenerateCalls[0]!.prompt);
  expect(last).toContain("Check the trail");
  expect(last).toContain("tool-1");
  expect(last).toContain("maps.weather");
  expect(last).not.toContain("tool-0");
  expect(last).not.toContain("maps.distance");
});

it("denies a widened output limit before it reaches any model", async () => {
  const model = new MockLanguageModelV4({ doGenerate: async () => result(validPlan) });
  await expect(route({ default: model }).generate("private", {
    providerOptions: { outputSchema: planSchema }, maxTokens: 50, planStep: () => ({ maxTokens: 51 }),
  })).rejects.toThrow();
  expect(model.doGenerateCalls).toHaveLength(0);
});

it("cancels a pending selection before the approved model can receive the prompt", async () => {
  const model = new MockLanguageModelV4({ doGenerate: async () => result(validPlan) });
  const actor = new AbortController();
  let select!: () => void;
  let proceed!: () => void;
  const entered = new Promise<void>(resolve => { select = resolve; });
  const waiting = new Promise<void>(resolve => { proceed = resolve; });
  const request = route({ default: model }).generate("private", {
    signal: actor.signal, providerOptions: { outputSchema: planSchema },
    async planStep() {
      select();
      await waiting;
      return {};
    },
  });
  await entered;
  actor.abort();
  proceed();
  await expect(request).rejects.toThrow();
  expect(model.doGenerateCalls).toHaveLength(0);
});

it("stops a superseded generation through the installed SDK before releasing a revised answer", async () => {
  let started!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  let interrupted = false;
  const prompts: string[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async ({ prompt, abortSignal }) => {
      prompts.push(JSON.stringify(prompt));
      if (prompts.length === 1) {
        if (!abortSignal) throw new Error("Missing generation deadline");
        started();
        await new Promise<never>((_, reject) => {
          abortSignal.addEventListener("abort", () => {
            interrupted = true;
            reject(abortSignal.reason);
          }, { once: true });
        });
      }
      return result({ type: "text", props: { text: "Revised selection." } });
    },
  });
  const runtime = makeNativeRuntime(route({ default: model }), {
    store: memorySessionStore(),
    scope: () => ({ application: "desk", tenant: "north", principal: "reader" }),
    steering: { id: "reader-v1", repeatable: true, authorize: () => true },
    limits: { timeoutMs: 10000 },
  });
  const handle = { kind: "in-process" as const };
  try {
    const { conversation } = await runtime.sessions.openSession(handle);
    const first = conversation.send("List the books.", { idempotencyKey: "opening" });
    await Promise.race([entered, first.then(() => { throw new Error("Missing initial generation"); })]);
    const edit = conversation.steer!(conversation.transcript().activeTurnId!, "Only fiction.", { idempotencyKey: "edit" });
    const [opening, correction] = await Promise.all([first, edit]);
    expect(interrupted).toBe(true);
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).not.toContain("Only fiction.");
    expect(prompts[1]).toContain("Only fiction.");
    expect(opening.receipt).not.toBe(correction.receipt);
    expect(opening.text).toBe("Revised selection.");
    expect(correction.text).toBe(opening.text);
    expect((await conversation.inspect!()).turns).toHaveLength(1);
  } finally { await runtime.teardown(handle); }
}, 15000);

it("cannot use network failover to bypass a private input limit or a failed counter", async () => {
  for (const reason of ["oversize", "unbound", "failed"]) {
    const model = new MockLanguageModelV4({ doGenerate: async () => result(validPlan) });
    const fallback = new MockLanguageModelV4({ doGenerate: async () => result(validPlan) });
    const agent = route({ default: model, fallback }, id => id === "default" && reason === "unbound" ? undefined : {
      capacityTokens: 20, outputTokens: 5, overheadTokens: 3,
      count() {
        if (id === "fallback") return 1;
        if (reason === "failed") throw new Error("private diagnostic");
        return 13;
      },
    }, ["default", "fallback"]);
    await expect(agent.generate("question", { providerOptions: { outputSchema: planSchema } }))
      .rejects.toMatchObject({ code: "context-window", message: "Model context unavailable" });
    expect(model.doGenerateCalls).toHaveLength(0);
    expect(fallback.doGenerateCalls).toHaveLength(0);
  }
});

it("applies the selected model's budget to streams, keeps a smaller explicit cap and counts repairs", async () => {
  const calls: string[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async () => result(validPlan),
    doStream: async () => ({
      stream: simulateReadableStream({ chunks: [
        { type: "text-start" as const, id: "p" },
        { type: "text-delta" as const, id: "p", delta: JSON.stringify(validPlan) },
        { type: "text-end" as const, id: "p" },
        { type: "finish" as const, finishReason: stop, usage },
      ] }),
    }),
  });
  const agent = route({ default: model }, () => ({
    capacityTokens: 50, outputTokens: 12, overheadTokens: 3,
    count(input) { calls.push(input); return 35; },
  }));
  const events = [];
  for await (const event of agent.stream("stream", { providerOptions: { outputSchema: planSchema } })) {
    events.push(event.kind);
  }
  expect(events.at(-1)).toBe("final");
  expect(model.doStreamCalls[0]?.maxOutputTokens).toBe(12);
  let validations = 0;
  // Simulate a host policy rejecting the first SDK-validated object at its own boundary.
  const schema = z.object({ type: z.literal("page"), title: z.string() }).superRefine((_, ctx) => {
    if (++validations === 2) ctx.addIssue({ code: "custom", message: "try again" });
  });
  await agent.generate("repair", { providerOptions: { outputSchema: schema }, maxTokens: 9 });
  expect(model.doGenerateCalls.map(c => c.maxOutputTokens)).toEqual([9, 9]);
  expect(calls).toHaveLength(3);
  expect(calls[2]).toContain("validation-issues");
});

it("ignores transport metadata without discounting same-named tool arguments", () => {
  const message = {
    role: "assistant", providerOptions: { cache: "envelope" },
    content: [{ type: "tool-call", providerMetadata: "envelope", input: { providerOptions: "argument" } }],
  };
  const framed = modelData({ prompt: [message] });
  expect(framed).toContain("argument");
  expect(framed).not.toContain("envelope");
});

it("counts a native prompt and the final provider payload with an installed tokenizer", async () => {
  const { loadTextCounter } = await import("@ever-zero/runtime-native/tokenizer");
  const count = await loadTextCounter("o200k_base");
  const model = new MockLanguageModelV4({ doGenerate: async () => result({ type: "text", props: { text: "ok" } }) });
  const receiving: string[] = [];
  const agent = route({ default: model }, () => ({
    capacityTokens: 1024, outputTokens: 80, overheadTokens: 32,
    count(input) { receiving.push(input); return count(input); },
  }));
  const measured: string[] = [];
  const runtime = makeNativeRuntime(agent, {
    store: memorySessionStore(), scope: () => ({ application: "desk", tenant: "north", principal: "reader-id" }),
    contextWindow: {
      capacityTokens: 160, outputTokens: 60, overheadTokens: 10,
      count(input) { measured.push(input.prompt); return count(input.prompt); },
    },
  });
  const { conversation } = await runtime.sessions.openSession({ kind: "in-process" });
  expect((await conversation.send("你好，世界！")).text).toBe("ok");
  expect((await conversation.send("two ".repeat(50))).text).toBe("ok");
  expect(measured.some(p => p.includes("conversation-data"))).toBe(true);
  expect(receiving).toHaveLength(2);
  expect(receiving[0]).toContain("你好，世界！");
  expect(receiving[1]).not.toContain("你好，世界！");
  expect(receiving[1]).not.toContain("reader-id");
  expect(model.doGenerateCalls.map(c => c.maxOutputTokens)).toEqual([60, 60]);
  expect(conversation.transcript().turns).toHaveLength(2);
}, 30000);
