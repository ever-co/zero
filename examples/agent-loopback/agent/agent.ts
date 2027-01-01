/** 056, 059. The parent and its reference specialist use deterministic AI SDK fixtures. */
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
      const input = JSON.stringify(options.prompt);
      if (input.includes("R-7819")) throw new Error("Page facts reached the planner");
      const output = input.includes("Arrange each section exactly once.") ?
        { sections: [
          { id: "pickup", format: "steps" }, { id: "hours", format: "paragraphs" },
          { id: "services", format: "bullets" },
        ] } : { plan };
      return {
        stream: simulateReadableStream({ chunks: [
          { type: "stream-start", warnings: [] },
          { type: "tool-call", toolCallId: "local-page", toolName: structured.name, input: JSON.stringify(output) },
          { type: "finish", finishReason: toolsDone, usage },
        ] }),
      };
    }
    const transcript = JSON.stringify(options.prompt);
    if (transcript.includes("delegate-reference")) {
      if (transcript.includes("error-text")) throw new Error("Local child rejected the task");
      const offer = options.tools?.find(tool => tool.name === "agent" || tool.name.endsWith("__agent"));
      const dispatched = transcript.includes("reference-lookup");
      const answered = transcript.includes("Reference shelf 41.");
      if (offer && !answered) {
        const name = dispatched ? "eve__task_wait" : offer.name;
        if (options.prompt.length > 24) throw new Error("Unsettled local child task");
        const input = dispatched ? { timeoutSeconds: 10 } : { model: "reference", message: "reference-lookup" };
        return {
          stream: simulateReadableStream({ chunks: [
            { type: "stream-start", warnings: [] },
            { type: "tool-call", toolCallId: "reference-" + options.prompt.length, toolName: name, input: JSON.stringify(input) },
            { type: "finish", finishReason: toolsDone, usage },
          ] }),
        };
      }
      return {
        stream: simulateReadableStream({ chunks: [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "r" },
          { type: "text-delta", id: "r", delta: answered ? "Reference verified." : "No specialist." },
          { type: "text-end", id: "r" },
          { type: "finish", finishReason, usage },
        ] }),
      };
    }
    const question = JSON.stringify(options.prompt.findLast(m => m.role === "user")?.content ?? "");
    if (question.includes("slow-library") && !question.includes("steer-library")) {
      // Steering must arrive before the first text. Leave time for the test client
      // to observe admission and submit its amendment on a busy worker.
      const initialDelayInMs = question.includes("slow-library-steering") ? 10000 : 2500;
      return {
        stream: simulateReadableStream({ initialDelayInMs, chunkDelayInMs: 750, chunks: [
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
    const reply = transcript.includes("recall-format")
      ? (transcript.includes("magnified print") ? "Large print." : "No preference.")
      : question.includes("verify-reference-index") ? "Index verified."
      : lookup && JSON.stringify(result ?? "").includes("East room · shelf 19") ? "Shelf 19."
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
