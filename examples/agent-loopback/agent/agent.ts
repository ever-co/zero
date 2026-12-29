/** 056, 059. The only model is a deterministic AI SDK fixture. */
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { defineAgent } from "eve";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const finishReason = { unified: "stop", raw: "stop" } as const;
const toolsDone = { unified: "tool-calls", raw: "tool-calls" } as const;
const plan = { type: "Page", props: { label: "local" } };

const model = new MockLanguageModelV4({
  modelId: "local-test",
  doGenerate: async () => ({
    content: [{ type: "text", text: "local-ready" }],
    finishReason, usage, warnings: [],
  }),
  doStream: async options => {
    // Reply through the structured output tool only when the service offers it.
    const structured = options.tools?.find(tool => tool.name === "eve__reply");
    if (structured) {
      return {
        stream: simulateReadableStream({ chunks: [
          { type: "stream-start", warnings: [] },
          { type: "tool-call", toolCallId: "local-page", toolName: structured.name, input: JSON.stringify({ plan }) },
          { type: "finish", finishReason: toolsDone, usage },
        ] }),
      };
    }
    const question = JSON.stringify(options.prompt.findLast(m => m.role === "user")?.content ?? "");
    if (question.includes("slow-library") && !question.includes("steer-library")) {
      return {
        stream: simulateReadableStream({ initialDelayInMs: 2500, chunkDelayInMs: 750, chunks: [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "p" },
          { type: "text-delta", id: "p", delta: "Reading" },
          { type: "text-delta", id: "p", delta: " room" },
          { type: "text-delta", id: "p", delta: " open." },
          { type: "text-end", id: "p" },
          { type: "finish", finishReason, usage },
        ] }),
      };
    }
    const choose = question.includes("choose-library");
    const result = options.prompt.findLast(m => m.role === "tool");
    const lookup = question.includes("sandbox-shelf");
    if (lookup && !result) {
      const tool = options.tools?.find(t => t.name === "shelf" || t.name.endsWith("__shelf"));
      if (!tool) throw new Error("Missing local shelf lookup");
      return {
        stream: simulateReadableStream({ chunks: [
          { type: "stream-start", warnings: [] },
          { type: "tool-call", toolCallId: "local-shelf", toolName: tool.name, input: "{}" },
          { type: "finish", finishReason: toolsDone, usage },
        ] }),
      };
    }
    if (choose && !result) {
      const ask = options.tools?.find(tool => tool.name === "ask_question" || tool.name.endsWith("__ask_question"));
      if (!ask) throw new Error("Missing local question tool");
      return {
        stream: simulateReadableStream({ chunks: [
          { type: "stream-start", warnings: [] },
          { type: "tool-call", toolCallId: "local-question", toolName: ask.name,
            input: JSON.stringify({ question: "Which library?" }) },
          { type: "finish", finishReason: toolsDone, usage },
        ] }),
      };
    }
    const reply = lookup && JSON.stringify(result ?? "").includes("East room · shelf 19") ? "Shelf 19."
      : question.includes("steer-library") ? "Revised request."
      : choose && JSON.stringify(result ?? "").includes("Central") ? "Central selected."
      : question.includes("reading room") ? "The reading room opens at nine."
      : question.includes("garden") ? "The garden closes at sunset." : "local-ready";
    return {
      stream: simulateReadableStream({ chunks: [
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "p" },
        { type: "text-delta", id: "p", delta: reply },
        { type: "text-end", id: "p" },
        { type: "finish", finishReason, usage },
      ] }),
    };
  },
});

export default defineAgent({ model });
