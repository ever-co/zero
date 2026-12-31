/** 073 T003–004, T006. Real provider runtime and storage conformance with a deterministic model. */
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { defineTool } from "eve/tools";
import { verifySessionStorage } from "eve/experimental/agent/storage";
import { memoryRecords, sqliteRecords } from "@ever-zero/runtime-native/records";
import { embeddedAgent, sessionOffer } from "../src/embedded.js";

const storage = [
  ["sqlite", true], ["sqlite", false], ["memory", true], ["memory", false],
] as const;

it.each(storage)("passes public %s storage conformance with batch enabled = %s", async (kind, enabled) => {
  using db = new DatabaseSync(":memory:");
  const { casMany, ...store } = kind === "memory" ? memoryRecords() : sqliteRecords(db, "conformance");
  await verifySessionStorage(() => enabled ? { ...store, casMany } : store);
});

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const finishReason = { unified: "stop", raw: "stop" } as const;

it.each(storage)("replays %s without repeating inference or widening the menu, single writes = %s", async (kind, singleWrites) => {
  using db = new DatabaseSync(":memory:");
  const store = kind === "memory" ? memoryRecords() : sqliteRecords(db, "application");
  const casMany = vi.fn(store.casMany);
  const observed: string[][] = [];
  const model = new MockLanguageModelV4({
    modelId: "catalog",
    doStream: async options => {
      observed.push((options.tools ?? []).map(t => t.name));
      return {
        stream: simulateReadableStream({ chunks: [
          { type: "stream-start", warnings: [] }, { type: "text-start", id: "p" },
          { type: "text-delta", id: "p", delta: "reply-" + observed.length }, { type: "text-end", id: "p" },
          { type: "finish", finishReason, usage },
        ] }),
      };
    },
  });
  const discover = vi.fn(async () => ["index", "admin"]);
  let allowed = true;
  const lookup = defineTool({
    description: "Read a public catalog entry",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: async () => "public",
  });
  const catalog = sessionOffer({
    tools: { index: lookup },
    authorize: () => allowed ? { scope: "reader", revision: "v1", names: ["index"] } : null,
    discover,
  });
  const open = () => embeddedAgent({ model, tools: { catalog }, modelContextWindowTokens: 32000 },
    { records: { ...store, casMany }, singleWrites });
  const first = open();
  const original = { sessionId: "session-a", deliveryId: "message-0" };
  try {
    expect((await first.run("first", original)).reply).toBe("reply-1");
    for (let i = 1; i <= 8; i++) {
      const result = await first.run("next", { ...original, deliveryId: "message-" + i });
      expect(result.reply).toBe("reply-" + (i + 1));
    }
    expect(discover).toHaveBeenCalledOnce();
    expect(observed[0]).toContain("index");
    expect(observed.flat()).not.toContain("admin");
    allowed = false;
    await first.run("last", { ...original, deliveryId: "revoked" });
    expect(observed.at(-1)).not.toContain("index");
    if (singleWrites) expect(casMany).not.toHaveBeenCalled();
    else expect(casMany).toHaveBeenCalled();
  } finally { await first.close(); }
  const reopened = open();
  try {
    const count = observed.length;
    expect((await reopened.run("first", original)).reply).toBe("reply-1");
    expect(observed).toHaveLength(count);
    allowed = true;
    await reopened.run("fresh", { sessionId: "session-b", deliveryId: "message-0" });
    expect(discover).toHaveBeenCalledTimes(2);
  } finally { await reopened.close(); }
}, 60_000);
