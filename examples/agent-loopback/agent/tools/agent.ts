/** 060 FR-013. The reader can delegate to one local specialist. */
import { defineServiceDelegation } from "@ever-zero/plugin-runtime-eve/delegation";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

const specialist = new MockLanguageModelV4({
  modelId: "local-reference",
  doStream: async () => ({
    stream: simulateReadableStream({ chunks: [
      { type: "stream-start", warnings: [] },
      { type: "text-start", id: "ticket" },
      { type: "text-delta", id: "ticket", delta: "Reference shelf 41." },
      { type: "text-end", id: "ticket" },
      { type: "finish", finishReason: { unified: "stop", raw: "stop" },
        usage: { inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 } } },
    ] }),
  }),
});

export default defineServiceDelegation(({ session }) =>
  session.auth.current?.principalId === "reader" ? {
    mode: "models", choices: { reference: { model: specialist, modelContextWindowTokens: 32_768, description: "Look up a reference shelf." } },
  } : null,
);
