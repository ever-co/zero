/** 073 T007. Public local example. Runs inside Chromium and uses no private data. */
import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream } from "ai";
import { defineTool } from "eve/tools";
import { embeddedAgent, sessionOffer } from "../dist/embedded.js";

const usage = {
  inputTokens: { total: 4, noCache: 4, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

globalThis.runLocal = async (name, local = "indexeddb") => {
  let calls = 0, discoveries = 0;
  const model = new MockLanguageModelV4({
    modelId: "browser-only",
    doStream: async options => {
      calls++;
      if (!options.tools.some(tool => tool.name === "lookup")) throw new Error("Missing browser tool");
      return {
        stream: simulateReadableStream({ chunks: [
          { type: "stream-start", warnings: [] }, { type: "text-start", id: "p" },
          { type: "text-delta", id: "p", delta: "public-" + name }, { type: "text-end", id: "p" },
          { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
        ] }),
      };
    },
  });
  const catalog = sessionOffer({
    tools: { lookup: defineTool({
      description: "Read a public index", inputSchema: { type: "object", properties: {} },
      execute: async () => "public",
    }) },
    authorize: () => ({ scope: name, revision: "v1", names: ["lookup"] }),
    discover: async () => { discoveries++; return ["lookup"]; },
  });
  const agent = embeddedAgent({ model, tools: { catalog }, modelContextWindowTokens: 32_000 }, { local, name });
  try {
    const result = await agent.run("Read", { sessionId: "catalog", deliveryId: "original" });
    if (result.status === "failed") throw new Error("Failed embedded turn");
    return { reply: result.reply, calls, discoveries };
  } finally { await agent.close(); }
};
