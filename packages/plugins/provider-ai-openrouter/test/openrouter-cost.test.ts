/**
 * The OpenRouter path's `cost.usd`, AT COST, through the REAL AI SDK (Ever One parity R110/R124).
 *
 * Nothing is mocked here: the real provider (`MaybeOfflineAgent` → `AiSdkAgent` → `ai` →
 * `@ai-sdk/openai-compatible`) talks to a fake OpenRouter on loopback that answers the way OpenRouter
 * does with usage accounting on. It proves, end to end:
 *   - every request turns usage accounting on (`usage: { include: true }` in the body);
 *   - a BYOK call costs OpenRouter's fee PLUS `cost_details.upstream_inference_cost` — the review's
 *     bug was `cost.usd = 0` here, because only `providerMetadata.gateway.cost` was read;
 *   - a non-BYOK call costs `usage.cost` alone (the upstream figure is never added twice);
 *   - a tool loop reports the cost of EVERY call, not only the last;
 *   - the streamed path reports the same at-cost figure.
 * Creds-free: no key leaves the process, and the fake server is the only network peer.
 */

import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { agentProvider, OPENROUTER_SECRET_REF } from "../src/index.js";

interface Captured {
  readonly path: string;
  readonly body: Record<string, unknown>;
}

/** What the fake OpenRouter answers for the n-th call (0-based). */
type Answer = (index: number, body: Record<string, unknown>) => { json?: unknown; sse?: unknown[] };

let server: Server;
let baseURL: string;
const requests: Captured[] = [];
let answer: Answer = () => ({ json: {} });

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => {
      raw += chunk.toString("utf8");
    });
    req.on("end", () => {
      const body = JSON.parse(raw) as Record<string, unknown>;
      requests.push({ path: req.url ?? "", body });
      const out = answer(requests.length - 1, body);
      if (out.sse !== undefined) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        for (const event of out.sse) res.write(`data: ${JSON.stringify(event)}\n\n`);
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(out.json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  requests.length = 0;
});

const planSchema = z.object({ type: z.literal("page"), title: z.string().min(1) }) as unknown as never;
const PLAN_JSON = JSON.stringify({ type: "page", title: "Hi" });

/** OpenRouter's response `usage` with accounting on. */
function usage(cost: number, byok: boolean, upstream?: number) {
  return {
    prompt_tokens: 9,
    completion_tokens: 4,
    total_tokens: 13,
    cost,
    is_byok: byok,
    ...(upstream !== undefined ? { cost_details: { upstream_inference_cost: upstream } } : {}),
  };
}

function completion(content: string | null, extra: Record<string, unknown> = {}, finish = "stop") {
  return {
    id: "gen-1",
    created: 1_760_000_000,
    model: "openai/gpt-4o-mini",
    choices: [{ index: 0, message: { role: "assistant", content, ...extra }, finish_reason: finish }],
  };
}

function recordingSpan() {
  const span = {
    attrs: {} as Record<string, unknown>,
    ended: false,
    setAttributes(a: Record<string, unknown>) {
      Object.assign(span.attrs, a);
    },
    addEvent() {},
    recordError() {},
    end() {
      span.ended = true;
    },
  };
  return span;
}

type Agent = {
  generate: (p: unknown, o?: unknown) => Promise<unknown>;
  stream: (p: unknown, o?: unknown) => AsyncIterable<unknown>;
};

function liveShapedAgent() {
  const sink: { span?: ReturnType<typeof recordingSpan> } = {};
  const impl = agentProvider.impl as (ctx: unknown) => Agent;
  const agent = impl({
    agent: { model: { vendor: "openai", name: "gpt-4o-mini" }, openrouter: { baseURL } },
    secret: { name: OPENROUTER_SECRET_REF, async resolve() { return "sk-or-test"; } },
    readEnv: () => undefined,
    startSpan: () => {
      const s = recordingSpan();
      sink.span = s;
      return s as never;
    },
  });
  return { agent, sink };
}

function opts(extra: Record<string, unknown> = {}) {
  return { providerOptions: { outputSchema: planSchema, kitVersion: "1", dataVersion: "d", tier: 3, tools: [], ...extra } } as never;
}

describe("OpenRouter cost.usd at cost, through the real AI SDK", () => {
  it("turns usage accounting on and reports a BYOK call as fee + upstream inference", async () => {
    answer = () => ({ json: { ...completion(PLAN_JSON), usage: usage(0.000005, true, 0.000087) } });
    const { agent, sink } = liveShapedAgent();
    await agent.generate("render", opts());

    expect(requests).toHaveLength(1);
    expect(requests[0]!.path).toBe("/api/v1/chat/completions");
    expect(requests[0]!.body["usage"]).toEqual({ include: true });
    expect(sink.span!.attrs["gateway.provider"]).toBe("openai");
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.000092, 12);
    expect(sink.span!.attrs["prompt.tokens"]).toBe(9);
  });

  it("a BYOK call whose OpenRouter fee is 0 still costs its upstream inference (was reported as $0)", async () => {
    answer = () => ({ json: { ...completion(PLAN_JSON), usage: usage(0, true, 0.000087) } });
    const { agent, sink } = liveShapedAgent();
    await agent.generate("render", opts());
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.000087, 12);
  });

  it("a non-BYOK call costs usage.cost alone (the upstream figure is already in it)", async () => {
    answer = () => ({ json: { ...completion(PLAN_JSON), usage: usage(0.00042, false, 0.0004) } });
    const { agent, sink } = liveShapedAgent();
    await agent.generate("render", opts());
    expect(sink.span!.attrs["cost.usd"]).toBe(0.00042);
  });

  it("a tool loop reports every call it made, not only the last", async () => {
    answer = (index) =>
      index === 0
        ? {
            json: {
              ...completion(
                null,
                {
                  tool_calls: [
                    { id: "call_1", type: "function", function: { name: "list_jobs", arguments: '{"team":"robotics"}' } },
                  ],
                },
                "tool_calls",
              ),
              usage: usage(0, true, 0.0001),
            },
          }
        : { json: { ...completion(PLAN_JSON), usage: usage(0, true, 0.0002) } };
    const { agent, sink } = liveShapedAgent();
    let invoked = 0;
    await agent.generate(
      "render",
      opts({
        tools: [
          {
            name: "list_jobs",
            input: z.object({ team: z.string() }),
            invoke: async () => {
              invoked += 1;
              return { rows: 2 };
            },
          },
        ],
      }),
    );
    expect(invoked).toBe(1);
    expect(requests).toHaveLength(2);
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.0003, 12);
  });

  it("the streamed path reports the same at-cost figure", async () => {
    const chunk = (delta: Record<string, unknown>, finish: string | null) => ({
      id: "gen-2",
      created: 1_760_000_000,
      model: "openai/gpt-4o-mini",
      choices: [{ index: 0, delta, finish_reason: finish }],
    });
    answer = () => ({
      sse: [
        chunk({ role: "assistant", content: PLAN_JSON.slice(0, 10) }, null),
        chunk({ content: PLAN_JSON.slice(10) }, "stop"),
        { id: "gen-2", created: 1_760_000_000, model: "openai/gpt-4o-mini", choices: [], usage: usage(0, true, 0.000087) },
      ],
    });
    const { agent, sink } = liveShapedAgent();
    for await (const _ of agent.stream("render", opts())) void _;
    expect(requests[0]!.body["stream"]).toBe(true);
    expect(requests[0]!.body["usage"]).toEqual({ include: true });
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.000087, 12);
  });
});
