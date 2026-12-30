/** 075. Shared selection cases plus the actual provider payload for each attempt. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { makeOutput, type AgentProvider, type GenOpts, type Prompt } from "@ever-zero/core";
import { makeNativeRuntime, memorySessionStore, type ContextInput } from "./index.js";

type Case = {
  label: string; costs: number[]; current: number; capacity: number; recap: number;
  output: number; overhead: number; keep: number | null; summary: boolean;
};
const cases: Case[] = JSON.parse(readFileSync(new URL(
  "../../../../docs/specs/075-model-context/cases-v1.json", import.meta.url,
), "utf8"));
const owner = { application: "desk", tenant: "north", principal: "private-name" };
const handle = { kind: "in-process" } as const;

function answer() {
  return makeOutput({
    plan: { type: "text", props: { text: "answer" } },
    schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
  });
}

it.each(cases)("fits $label without rewriting a receipt", async test => {
  const calls: string[] = [];
  const count = vi.fn((input: ContextInput) => {
    if (input.message !== "current") return 1;
    expect(Object.isFrozen(input)).toBe(true);
    expect(Object.isFrozen(input.history)).toBe(true);
    expect(JSON.stringify(input)).not.toContain(owner.principal);
    return test.current + (input.recap ? test.recap : 0) +
      input.history.reduce((sum, item) => sum + test.costs[Number(item.user.slice(1))]!, 0);
  });
  const generate = async (prompt: Prompt, opts?: GenOpts) => {
    expect(opts?.maxTokens).toBe(test.output);
    calls.push(typeof prompt === "string" ? prompt : String(prompt.intent));
    return answer();
  };
  const host = makeNativeRuntime({ generate, async *stream() {} }, {
    store: memorySessionStore(), scope: () => owner,
    contextWindow: { capacityTokens: test.capacity, outputTokens: test.output, overheadTokens: test.overhead, count },
    ...(test.recap && { recap: { recent: test.costs.length, maxBytes: 128, summarize: () => "older recap" } }),
  });
  const session = (await host.sessions.openSession(handle)).conversation;
  const seed = [...(test.recap ? ["oldest"] : []), ...test.costs.map((_, i) => "e" + i)];
  for (const user of seed) expect((await session.send(user, { idempotencyKey: user })).status).toBe("completed");
  const send = () => session.send("current", { idempotencyKey: "new" });
  const reply = await send();
  expect(reply.status).toBe(test.keep === null ? "failed" : "completed");
  const attempts = count.mock.calls.length;
  expect(await send()).toEqual(reply);
  if (seed[0]) expect((await session.send(seed[0], { idempotencyKey: seed[0] })).text).toBe("answer");
  expect(count).toHaveBeenCalledTimes(attempts);
  expect(session.transcript().turns.map(t => t.message)).toEqual([...seed, "current"]);
  expect(calls).toHaveLength(seed.length + Number(test.keep !== null));
  if (test.keep === null) return;
  const prompt = calls.at(-1)!;
  expect(prompt.includes("older recap")).toBe(test.summary);
  expect(prompt).not.toContain("oldest");
  expect(prompt).toContain('"current"');
  for (const i of test.costs.keys()) {
    expect(prompt.includes('"user":"e' + i + '"')).toBe(i >= test.costs.length - test.keep);
  }
});

it("counts the inline file and approved answer before streaming and keeps the lower output cap", async () => {
  const inputs: ContextInput[] = [];
  let received = "";
  const host = makeNativeRuntime({
    async generate() { throw new Error("expected streaming"); },
    async *stream(prompt, opts) {
      expect(opts?.maxTokens).toBe(5);
      received = typeof prompt === "string" ? prompt : String(prompt.intent);
      yield { kind: "final", output: answer() };
    },
  }, {
    store: memorySessionStore(), scope: () => owner, limits: { maxTokens: 5 }, streamReplies: true,
    contextWindow: { capacityTokens: 64, outputTokens: 8, count(input) { inputs.push(input); return 42; } },
    interactions: {
      id: "reader", ttlMs: 30000, request: () => ({ kind: "question", prompt: "Format?" }), validate: () => true,
    },
  });
  const session = (await host.sessions.openSession(handle)).conversation;
  await session.attachments!.send("read", [{ filename: "a.txt", mediaType: "text/plain", data: Buffer.from("evidence") }]);
  expect(inputs).toEqual([]);
  const interactionId = session.transcript().interaction!.id;
  expect((await session.respond([{ interactionId, text: "concise" }])).text).toBe("answer");
  expect(inputs[0]?.prompt).toBe(received);
  expect(received).toContain("evidence");
  expect(received).toContain("concise");
});

it("remeasures the amended question and refuses the draft before another inference", async () => {
  let entered!: () => void;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  let calls = 0;
  const agent: AgentProvider = {
    async generate(_, opts) {
      calls++;
      entered();
      await new Promise(resolve => opts!.signal!.addEventListener("abort", resolve, { once: true }));
      return answer();
    },
    async *stream() {},
  };
  const host = makeNativeRuntime(agent, {
    store: memorySessionStore(), scope: () => owner,
    steering: { id: "test", repeatable: true, authorize: () => true },
    contextWindow: { capacityTokens: 10, outputTokens: 4, count: input => input.message.length },
  });
  const session = (await host.sessions.openSession(handle)).conversation;
  const running = session.send("books");
  await ready;
  const edit = session.steer!(session.transcript().activeTurnId!, "in French", { idempotencyKey: "edit" });
  expect((await running).status).toBe("failed");
  expect((await edit).status).toBe("failed");
  expect(calls).toBe(1);
});

it("does not call generation after a failed private count", async () => {
  const generate = vi.fn(async () => answer());
  const host = makeNativeRuntime({ generate, async *stream() {} }, {
    store: memorySessionStore(), scope: () => owner,
    contextWindow: { capacityTokens: 10, outputTokens: 4, count() { throw new Error("private diagnostic"); } },
  });
  const session = (await host.sessions.openSession(handle)).conversation;
  expect((await session.send("books")).status).toBe("failed");
  expect(generate).not.toHaveBeenCalled();
  expect(JSON.stringify(await session.inspect!())).not.toContain("diagnostic");
});
