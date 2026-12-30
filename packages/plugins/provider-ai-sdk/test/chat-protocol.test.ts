/** 062 FR-015. Run the installed compatible provider with an in-process HTTP fixture. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";
import { AiSdkAgent } from "../src/agent.js";
import { resolveOpenAICompatibleGateway } from "../src/gateway.js";
import { fakeConfig, fakeSecret } from "./fixtures.js";

const example: {
  model: string; question: string; answer: string; room: string; opening: string;
  allowance: number; debits: number[]; calls: [string, string, unknown][];
} = JSON.parse(readFileSync(new URL("../../../../docs/specs/062-rust-agent/chat-v1.json", import.meta.url), "utf8"));

it("discovers and invokes a scoped tool over chat completions and replays the final reply", async () => {
  const requests: { model: string; messages: { role: string; content: string; tool_call_id?: string }[] }[] = [];
  const baseURL = "https://chat.invalid/v1";
  const config = fakeConfig();
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    expect(request.url).toBe(baseURL + "/chat/completions");
    expect(request.method).toBe("POST");
    const index = requests.length;
    requests.push(await request.json());
    const call = example.calls[index];
    const message = call ? {
      role: "assistant", content: null, tool_calls: [{
        id: call[0], type: "function", function: { name: call[1], arguments: JSON.stringify(call[2]) },
      }],
    } : {
      role: "assistant", content: JSON.stringify({ type: "text", props: { text: example.answer } }),
    };
    return Response.json({
      id: "local-" + index, model: example.model, object: "chat.completion", created: 1,
      choices: [{ index: 0, message, finish_reason: call ? "tool_calls" : "stop" }],
      usage: { prompt_tokens: 50, completion_tokens: example.debits[index], total_tokens: 50 + example.debits[index]! },
    });
  };
  vi.stubGlobal("fetch", transport);
  try {
    const agent = new AiSdkAgent({
      config, secret: fakeSecret("AI_GATEWAY_API_KEY", "fixture"),
      gatewayFactory: () => ({
        ...resolveOpenAICompatibleGateway(config, { baseURL, protocol: "openai-compatible" }),
        chain: [example.model],
      }),
      gate: { async check() { return { allow: true }; } },
    });
    const execute = vi.fn(() => ({ opens: example.opening }));
    const runtime = makeNativeRuntime(agent, {
      store: memorySessionStore(), limits: { maxTokens: example.allowance },
      scope: () => ({ application: "desk", tenant: "north", principal: "reader" }),
      composition: {
        select: () => ({ catalog: [{
          namespace: "desk", usage: "Supply a room", tool: {
            name: "hours", source: "wired", inputSchema: z.object({ room: z.literal(example.room) }), execute,
          },
        }] }),
        authorize: (_, grant) => grant.name === "desk.hours",
      },
    });
    const { conversation } = await runtime.sessions.openSession({ kind: "in-process" });
    const ask = () => conversation.send(example.question, { idempotencyKey: "chat-key" });
    const reply = await ask();
    expect(reply).toMatchObject({ status: "completed", text: example.answer });
    expect(await ask()).toEqual(reply);
    expect(execute).toHaveBeenCalledOnce();
    expect(requests.map(r => r.model)).toEqual(Array(3).fill(example.model));
    expect(JSON.stringify(requests[0])).toContain(example.question);
    expect(requests[2]!.messages.filter(m => m.role === "tool").map(m => m.tool_call_id))
      .toEqual(example.calls.map(call => call[0]));
    expect(JSON.stringify(requests[2])).toContain(example.opening);
  } finally { vi.unstubAllGlobals(); }
});
