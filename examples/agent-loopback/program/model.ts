/** 063 T024. Exercise the service with a fixed, network-free model. */
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import { completedProgramValue } from "@ever-zero/plugin-runtime-eve/programs";
import { deniedProgram, roomProgram } from "./scenario.js";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const count = z.number().int().min(0);
const room = z.strictObject({ desk: z.number().int(), opens: z.string(), collection: z.string() });
const refused = z.object({
  result: z.strictObject({ denied: z.literal(true), desk: z.literal(17) }),
  calls: z.object({ completed: z.literal(1), rejected: count.optional() }),
  error: z.never().optional(),
});

export const model = new MockLanguageModelV4({
  modelId: "reading-program",
  doStream: async options => {
    const input = JSON.stringify(options.prompt.find(message => message.role === "user")?.content);
    const direct = input?.includes("direct-ticket");
    const denied = input?.includes("program-ticket");
    const target = direct ? "reserved" : "program";
    const tool = options.tools?.find(item => item.name === target || item.name.endsWith("__" + target));
    if (!tool) throw new Error("Missing reviewed tool");
    const toolCallId = direct ? "direct-1" : denied ? "denied-1" : "room-1";
    const message = options.prompt.findLast(item => item.role === "tool");
    const response = message?.content.find(part => part.type === "tool-result" &&
      part.toolCallId === toolCallId && part.toolName === tool.name);
    if (!message) {
      const args = direct ? {} : { js: denied ? deniedProgram : roomProgram };
      return {
        stream: simulateReadableStream({ chunks: [
          { type: "stream-start", warnings: [] },
          { type: "tool-call", toolCallId, toolName: tool.name, input: JSON.stringify(args) },
          { type: "finish", finishReason: { unified: "tool-calls", raw: "tool-calls" }, usage },
        ] }),
      };
    }
    if (response?.type !== "tool-result" || response.output.type !== "json") {
      throw new Error("Expected the requested tool's JSON response");
    }
    const value = response.output.value;
    let answer: string;
    if (direct) {
      answer = z.strictObject({ ticket: z.string() }).parse(value).ticket;
    } else if (denied) {
      refused.parse(value);
      answer = "Direct lookup required.";
    } else {
      const result = room.parse(completedProgramValue(response.output, 3));
      answer = result.collection + " desk " + result.desk + " opens at " + result.opens + ".";
    }
    return {
      stream: simulateReadableStream({ chunks: [
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "p" },
        { type: "text-delta", id: "p", delta: answer },
        { type: "text-end", id: "p" },
        { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
      ] }),
    };
  },
});
