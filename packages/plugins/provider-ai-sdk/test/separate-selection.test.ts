import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { AiSdkAgent, type AgentDeps } from "../src/agent.js";
import { resolveOpenAICompatibleGateway } from "../src/gateway.js";
import { fakeConfig, fakeSecret, planSchema, validPlan } from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

interface Body {
  response_format?: { type: string };
  tool_choice?: string;
  tools?: Array<{ function: { name: string } }>;
  messages: Array<{ role: string; content: string }>;
  stream?: boolean;
}

// Exercise the installed SDK down to its HTTP boundary, including the second request.
function fixture(name = "answer-directly", enabled = true, permit = true) {
  const calls: Body[] = [];
  const execute = vi.fn(async () => ({ saved: "home" }));
  const check = vi.fn(async () => permit ? { allow: true as const } : { allow: false as const, reason: "refused" });
  const deps: AgentDeps = {
    config: fakeConfig({ model: { vendor: "local", name: "test" } }),
    secret: fakeSecret("AI_GATEWAY_API_KEY", "fixture"),
    separateToolSelection: enabled,
    gate: { check },
    gatewayFactory: (config) => resolveOpenAICompatibleGateway(config, { baseURL: "http://127.0.0.1:1/v1" }),
  };
  vi.stubGlobal("fetch", async (_input: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Body;
    calls.push(body);
    const select = name === "repeat" || (calls.length === 1 && body.tool_choice === "required" && name !== "ignore");
    const message = select
      ? { role: "assistant", tool_calls: [{
          index: 0, id: "c" + calls.length, type: "function",
          function: { name: name === "repeat" ? "save" : name, arguments: "{}" },
        }] }
      : { role: "assistant", content: JSON.stringify(validPlan) };
    const reason = select ? "tool_calls" : "stop";
    const base = { id: "test", model: "test", created: 1 };
    if (body.stream) {
      const part = { ...base, choices: [{ index: 0, delta: message, finish_reason: reason }] };
      return new Response("data: " + JSON.stringify(part) + "\n\ndata: [DONE]\n\n", {
        headers: { "content-type": "text/event-stream" },
      });
    }
    return Response.json({ ...base, choices: [{ index: 0, message, finish_reason: reason }] });
  });
  const agent = new AiSdkAgent(deps);
  const opts = {
    providerOptions: { outputSchema: planSchema },
    tools: { save: { inputSchema: z.object({}), execute } },
  };
  return { calls, execute, check, agent, opts };
}

it.each(["answer-directly", "save"])("separates %s from the structured answer", async (name) => {
  const { agent, opts, calls, check, execute } = fixture(name);
  await agent.generate("A question", opts);
  expect(calls).toHaveLength(2);
  expect(calls[0]?.response_format).toBeUndefined();
  expect(calls[0]?.tool_choice).toBe("required");
  expect(calls[0]?.tools?.map((t) => t.function.name).sort()).toEqual(["answer-directly", "save"]);
  expect(calls[1]?.response_format?.type).toBe("json_schema");
  expect(calls[1]?.tool_choice).not.toBe("required");
  expect(calls[1]?.messages.find((m) => m.role === "tool")?.content).toContain(name === "save" ? "home" : "No project action");
  expect(check).toHaveBeenCalledOnce();
  expect(execute).toHaveBeenCalledTimes(name === "save" ? 1 : 0);
});

it("keeps denied calls behind the gate and streams one final", async () => {
  const { agent, opts, calls, check, execute } = fixture("save", true, false);
  const events = [];
  for await (const event of agent.stream("Save", opts)) events.push(event.kind);
  expect(events.filter((e) => e === "final")).toHaveLength(1);
  expect(check).toHaveBeenCalledOnce();
  expect(execute).not.toHaveBeenCalled();
  expect(calls).toHaveLength(2);
  expect(calls[1]?.response_format?.type).toBe("json_schema");
  expect(calls[1]?.messages.find((m) => m.role === "tool")?.content).toContain("refused");
});

it("rejects a free reply in the selection step even when it resembles a valid final", async () => {
  const { agent, opts, execute } = fixture("ignore");
  await expect(agent.generate("Question", opts)).rejects.toThrow();
  expect(execute).not.toHaveBeenCalled();
});

it("does not execute another action if the model ignores the final step's tool restriction", async () => {
  const { agent, opts, execute, calls } = fixture("repeat");
  await expect(agent.generate("Save", opts)).rejects.toThrow();
  expect(execute).toHaveBeenCalledOnce();
  expect(calls).toHaveLength(2);
});

it.each(["default", "no tools", "one step", "stop tool", "own choice", "custom step"])(
  "leaves %s on the normal structured path", async (mode) => {
    const { agent, opts, calls } = fixture("save", mode !== "default");
    await agent.generate("Question", {
      providerOptions: { ...opts.providerOptions, ...(mode === "custom step" ? { prepareStep: async () => ({}) } : {}) },
      tools: mode === "no tools" ? {} : mode === "stop tool" ? { stop: { inputSchema: z.object({}) } }
        : mode === "own choice" ? { "answer-directly": opts.tools.save } : opts.tools,
      ...(mode === "one step" ? { stopWhen: { kind: "stepCount" as const, n: 1 } } : {}),
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.response_format?.type).toBe("json_schema");
    expect(calls[0]?.tool_choice).not.toBe("required");
  },
);

it.each(["generate", "stream"])("keeps the host's model plan in control during %s", async mode => {
  const { agent, opts, calls, execute } = fixture("save");
  const planStep = vi.fn(() => ({ maxTokens: 48 }));
  const options = { ...opts, maxTokens: 64, planStep };
  if (mode === "generate") {
    await agent.generate("A question", options);
  } else {
    const kinds = [];
    for await (const event of agent.stream("A question", options)) kinds.push(event.kind);
    expect(kinds.at(-1)).toBe("final");
  }
  expect(planStep).toHaveBeenCalledOnce();
  expect(calls).toHaveLength(1);
  expect(calls[0]?.response_format?.type).toBe("json_schema");
  expect(calls[0]?.tools?.map(t => t.function.name)).toEqual(["save"]);
  expect(execute).not.toHaveBeenCalled();
});
