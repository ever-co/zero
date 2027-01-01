/** 063 FR-011–013. Verify data delivered to a native provider, including replay. */
import { readFileSync } from "node:fs";
import { makeOutput, type Prompt } from "@ever-zero/core";
import { expect, it, vi } from "vitest";
import { makeNativeRuntime, memorySessionStore, type HistoryRecap } from "./index.js";

type Case = {
  pairs: [string, string][];
  recent: number;
  bytes: number;
  max: number;
  summary: string | null;
  keep: number;
};

const cases: Case[] = JSON.parse(readFileSync(new URL(
  "../../../../docs/specs/063-turn-composition/recap-v1.json", import.meta.url,
), "utf8"));

function setup(pairs: Case["pairs"], recap?: HistoryRecap, maxHistoryBytes = 8192) {
  const inputs: string[] = [];
  const runtime = makeNativeRuntime({
    async generate(prompt: Prompt) {
      const text = pairs[inputs.length]?.[1] ?? "done";
      inputs.push(typeof prompt === "string" ? prompt : String(prompt.intent));
      return makeOutput({
        plan: { type: "text", props: { text } },
        schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
      });
    },
    async *stream() {},
  }, {
    store: memorySessionStore(), scope: () => ({ application: "desk", tenant: "north", principal: "owner" }),
    limits: { maxHistoryBytes }, recap,
  });
  return {
    async deliver() {
      const { conversation } = await runtime.sessions.openSession({ kind: "in-process" });
      for (const [user] of pairs) expect((await conversation.send(user)).status).toBe("completed");
      const reply = await conversation.send("current", { idempotencyKey: "same" });
      expect(reply.status).toBe("completed");
      expect(await conversation.send("current", { idempotencyKey: "same" })).toEqual(reply);
      expect(inputs).toHaveLength(pairs.length + 1);
      return conversation;
    },
    inputs,
  };
}

it.each(cases)("selects complete exchanges and a bounded summary for case %#", async test => {
  const { pairs, recent, bytes, max, summary, keep } = test;
  const { deliver, inputs } = setup(pairs, recent ? { recent, maxBytes: max } : undefined, bytes);
  const c = await deliver();
  const last = inputs.at(-1)!;
  const recap = last.match(/<conversation-summary>(.*?)<\/conversation-summary>/u)?.[1];
  const history = last.match(/<conversation-data>(.*?)<\/conversation-data>/u)?.[1];
  expect(JSON.parse(recap ?? "null")).toEqual(summary);
  expect(JSON.parse(history ?? "[]")).toEqual(pairs.slice(pairs.length - keep).map(([user, assistant]) => ({ user, assistant })));
  expect(Buffer.byteLength(history ?? "") + Buffer.byteLength(recap ?? "")).toBeLessThanOrEqual(bytes);
  expect(c.transcript().turns).toHaveLength(pairs.length + 1);
  expect(last).not.toContain("<a>");
  await c.clear();
  await c.send("new");
  expect(inputs.at(-1)).not.toContain("<conversation-");
});

it("passes only retained text to local code and does not summarize committed retries", async () => {
  const summarize = vi.fn(() => "</conversation-summary>");
  const { deliver, inputs } = setup([["earlier", "long response ".repeat(9)], ["now", "OK"]], {
    recent: 1, maxBytes: 128, summarize,
  });
  const conversation = await deliver();
  expect(summarize).toHaveBeenCalledExactlyOnceWith([{ user: "earlier", assistant: "long response ".repeat(9) }], 128);
  expect(inputs.at(-1)).toContain("\\u003c/conversation-summary\\u003e");
  await conversation.clear();
  await conversation.send("again");
  expect(summarize).toHaveBeenCalledTimes(1);
});

it("falls back to complete exchanges when a summary cannot be used", async () => {
  for (const summarize of [
    () => { throw new Error("local diagnostic"); }, () => "x".repeat(75), () => " ", () => "bad\0",
    () => "\ud800", () => undefined, () => "🪴".repeat(60),
  ]) {
    const { deliver, inputs } = setup([["earlier", "short"], ["last", "ok"]], { recent: 1, maxBytes: 128, summarize });
    await deliver();
    expect(inputs.at(-1)).not.toContain("conversation-summary");
    expect(inputs.at(-1)).toContain("earlier");
  }
});

it("excludes compacted text even when the summarizer looks back beyond eight turns", async () => {
  const { deliver, inputs } = setup([
    ["private", "early."],
    ...Array.from({ length: 8 }, (_, i): [string, string] => ["q" + i, "safe."]),
  ], { recent: 1, maxBytes: 512 });
  const conversation = await deliver();
  expect(inputs.at(-1)).toContain("early.");
  await conversation.compact();
  await conversation.send("after");
  expect(inputs.at(-1)).toContain("safe.");
  expect(inputs.at(-1)).not.toContain("early.");
});

it("rechecks the actor after summary generation on direct provider calls", async () => {
  let principal = "reader";
  const generate = vi.fn(async () => makeOutput({
    plan: { type: "text", props: { text: "done" } },
    schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
  }));
  const runtime = makeNativeRuntime({ generate, async *stream() {} }, {
    store: memorySessionStore(), scope: () => ({ application: "desk", tenant: "north", principal }),
    recap: { recent: 1, maxBytes: 64, summarize: () => { principal = "other"; return "done"; } },
  });
  const session = await runtime.sessions.openSession({ kind: "in-process" });
  await session.conversation.send("one");
  await session.conversation.send("two");
  await expect(session.facet.generate("question")).rejects.toThrow("unavailable");
  expect(generate).toHaveBeenCalledTimes(2);
});
