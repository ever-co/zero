/** 062 FR-015. Run the installed compatible provider with an in-process HTTP fixture. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";
import { AiSdkAgent } from "../src/agent.js";
import { resolveCustomGateway, resolveOpenAICompatibleGateway } from "../src/gateway.js";
import { strictChatFetch } from "../src/chat-stream.js";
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

const live: {
  prefix: string; suffix: string; answer: string; preamble: string; end: string;
  invalidFinish: string[]; toolSplit: number;
} = JSON.parse(readFileSync(new URL("../../../../docs/specs/062-rust-agent/chat-stream-v1.json", import.meta.url), "utf8"));

function frame(delta: unknown, finish_reason: string | null = null) {
  const choices = [{ index: 0, delta, finish_reason }];
  return 'data: {"id":"step",\r\ndata: "choices":' + JSON.stringify(choices) + "}\r\n\r\n";
}
function usage(n: number) {
  return "data: " + JSON.stringify({ choices: [], usage: {
    prompt_tokens: 50, completion_tokens: n, total_tokens: 50 + n,
  } }) + "\n\n";
}
function answer() {
  const start = '{"type":"text","props":{"text":"' + live.prefix;
  return [
    live.preamble + frame({ role: "assistant", reasoning_content: "private", content: start }),
    frame({ content: live.suffix + '"}}' }) + frame({}, "stop") + usage(7),
  ] as const;
}
function split(controller: ReadableStreamDefaultController<Uint8Array>, input: string) {
  for (const byte of new TextEncoder().encode(input)) controller.enqueue(Uint8Array.of(byte));
}

async function streaming(
  body: (index: number, controller: ReadableStreamDefaultController<Uint8Array>) => void,
  catalog = false,
) {
  const baseURL = "https://chat.invalid/v1";
  const config = fakeConfig();
  const requests: Record<string, unknown>[] = [];
  const execute = vi.fn(() => ({ opens: example.opening }));
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const i = requests.length;
    requests.push(await request.json());
    return new Response(new ReadableStream<Uint8Array>({ start(controller) { body(i, controller); } }), {
      headers: { "content-type": "text/event-stream; charset=utf-8" },
    });
  };
  vi.stubGlobal("fetch", transport);
  const agent = new AiSdkAgent({
    config, secret: fakeSecret("AI_GATEWAY_API_KEY", "fixture"),
    gatewayFactory: () => ({
      ...resolveOpenAICompatibleGateway(config, { baseURL, protocol: "openai-compatible", strictChatStream: true }),
      chain: [example.model],
    }),
    gate: { async check() { return { allow: true }; } },
  });
  const runtime = makeNativeRuntime(agent, {
    store: memorySessionStore(), streamReplies: true, limits: { maxTokens: example.allowance },
    scope: () => ({ application: "desk", tenant: "north", principal: "reader" }),
    ...(catalog ? { composition: {
      select: () => ({ catalog: [{
        namespace: "desk", usage: "Supply a room", tool: {
          name: "hours", source: "wired" as const, inputSchema: z.object({ room: z.literal(example.room) }), execute,
        },
      }] }),
      authorize: (_, grant) => grant.name === "desk.hours",
    } } : {}),
  });
  const { conversation } = await runtime.sessions.openSession({ kind: "in-process" });
  const ask = () => conversation.send(example.question, { idempotencyKey: "live-chat" });
  return { conversation, ask, requests, execute };
}

it("streams projected text before completion and recovers the settled receipt", async () => {
  let gate: ReadableStreamDefaultController<Uint8Array> | undefined;
  try {
    const { conversation, ask, requests } = await streaming((_, out) => {
      gate = out;
      split(out, answer()[0]);
    });
    const sending = ask();
    await vi.waitFor(() => expect(gate).toBeDefined());
    const receipt = (await conversation.inspect()).turns[0]!.turnId;
    await vi.waitFor(async () => expect(await conversation.progress(receipt)).toMatchObject({
      status: "running", preview: live.prefix,
    }), { timeout: 3000 });
    split(gate!, answer()[1] + live.end);
    expect(await conversation.recover(receipt)).toBeUndefined();
    gate!.close();
    gate = undefined;
    const result = await sending;
    expect(result).toMatchObject({ status: "completed", text: live.answer });
    expect((await conversation.progress(receipt))?.preview).toBeUndefined();
    expect(await conversation.recover(receipt)).toEqual(result);
    expect(await ask()).toEqual(result);
    expect(requests).toEqual([expect.objectContaining({ stream: true, stream_options: { include_usage: true } })]);
  } finally { gate?.error(new Error("stop")); vi.unstubAllGlobals(); }
});

it.each(["missing", "extra", "unfinished", ...live.invalidFinish])("rejects a complete-looking plan on %s", async mode => {
  try {
    const { ask, requests } = await streaming((_, out) => {
      let wire = answer().join("") + live.end;
      if (mode === "missing") wire = answer().join("");
      else if (mode === "extra") wire += live.end;
      else if (mode === "unfinished") wire = wire.trimEnd();
      else wire = wire.replace('"stop"', JSON.stringify(mode));
      out.enqueue(new TextEncoder().encode(wire));
      out.close();
    });
    const result = await ask();
    expect(result).toMatchObject({ status: "failed" });
    expect(result.text).toBeUndefined();
    expect(await ask()).toEqual(result);
    expect(requests).toHaveLength(1);
  } finally { vi.unstubAllGlobals(); }
});

it.each(["ok", "missing", "late", "usage", "id", "invalid"])("holds split tools until a clean EOF for %s", async mode => {
  let pending: ReadableStreamDefaultController<Uint8Array> | undefined;
  try {
    const { ask, requests, execute } = await streaming((i, out) => {
      const call = example.calls[i];
      if (!call) {
        split(out, answer().join("") + live.end);
        out.close();
        return;
      }
      const [id, name, input] = call;
      const args = JSON.stringify(input);
      const change = i === 1;
      const first = { index: 0, type: "function", id, function: { name, arguments: args.slice(0, live.toolSplit) } };
      const last = { index: 0, ...(change && mode === "id" ? { id: "wrong" } : {}),
        function: { arguments: change && mode === "invalid" ? "}" : args.slice(live.toolSplit) } };
      split(out, live.preamble + frame({ tool_calls: [first] }) + frame({ tool_calls: [last] }, "tool_calls"));
      if (!change || mode !== "usage") split(out, usage(example.debits[i]!));
      if (!change || mode !== "missing") split(out, live.end);
      if (change && (mode === "late" || mode === "ok")) pending = out;
      else out.close();
    }, true);
    const sending = ask();
    if (mode === "late" || mode === "ok") {
      await vi.waitFor(() => expect(pending).toBeDefined(), { timeout: 3000 });
      expect(execute).not.toHaveBeenCalled();
      if (mode === "late") pending!.error(new Error("late"));
      else pending!.close();
      pending = undefined;
    }
    const result = await sending;
    expect(result.status).toBe(mode === "ok" ? "completed" : "failed");
    if (mode === "ok") expect(result.text).toBe(live.answer);
    expect(await ask()).toEqual(result);
    expect(execute).toHaveBeenCalledTimes(mode === "ok" ? 1 : 0);
    expect(requests).toHaveLength(mode === "ok" ? 3 : 2);
  } finally { pending?.error(new Error("stop")); vi.unstubAllGlobals(); }
});

it("requires an explicit compatible endpoint and reserves stream options", () => {
  const config = fakeConfig();
  const options = { strictChatStream: true, baseURL: "https://chat.invalid/v1" };
  expect(() => resolveCustomGateway(config, options)).toThrow(/compatible chat protocol/);
  expect(() => resolveOpenAICompatibleGateway(config, { strictChatStream: true })).toThrow(/endpoint/);
  for (const extraBody of [{ n: 2 }, { stream: false }, { stream_options: {} }]) {
    expect(() => resolveOpenAICompatibleGateway(config, { ...options, extraBody })).toThrow(/choice count/);
  }
});

it("checks response type, framing, UTF-8, cumulative bytes and message identity", async () => {
  const send = async (data: (string | Uint8Array)[], type = "text/event-stream") => {
    vi.stubGlobal("fetch", async (_input: unknown, init?: RequestInit) => {
      expect(init).toMatchObject({ cache: "no-store", redirect: "error" });
      return new Response(new ReadableStream<Uint8Array>({ start(out) {
        for (const part of data) out.enqueue(typeof part === "string" ? new TextEncoder().encode(part) : part);
        out.close();
      } }), { headers: { "content-type": type } });
    });
    const result = await strictChatFetch("https://chat.invalid/v1", { body: '{"stream":true}' });
    return result.text();
  };
  const [a, b] = answer();
  const wire = a + b + live.end;
  try {
    expect(await send([wire])).not.toContain("private");
    expect(await send([wire.replaceAll("\r\n", "\r")])).toContain("[DONE]");
    await expect(send([wire], "application/json")).rejects.toThrow();
    for (const invalid of [
      [Uint8Array.of(255), wire], [":".repeat(131072), "x".repeat(131072), "\n", wire],
      [a, b.replace("step", "different"), live.end], [a, b, usage(12), live.end],
      ['data: {"error":"private"}\n\n', wire], ["event: error\n", frame({}), wire],
      [frame({ refusal: "declined" }), wire], [frame({ role: "user" }), wire],
      [a, frame({ tool_calls: [{}] }), b, live.end], [wire.replace('"index":0', '"index":1')],
      [wire, "data: partial"], [a, b, b, live.end],
    ]) await expect(send(invalid)).rejects.toThrow();
  } finally { vi.unstubAllGlobals(); }
});
