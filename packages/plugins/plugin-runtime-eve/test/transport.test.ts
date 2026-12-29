/** 056 FR-001–004. Use the actual installed client against a deterministic wire transport. */
import { describe, expect, it } from "vitest";
import { unwrap, type RuntimeCtx } from "@ever-zero/core";
import { createEveRuntime, loadEveClient } from "../src/index.js";
import type { EveClientOptions } from "../src/index.js";

const origin = "https://agent.example.org/proxy/eve/v1";
const plan = { type: "article", props: { title: "Test" } };

function scenario(outcome = "handled", value: unknown = { plan }) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let ended = false;
  let index = 0;
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture");
    expect(url.pathname.startsWith("/proxy/eve/v1/")).toBe(true);
    const path = url.pathname.slice("/proxy/eve/v1/".length);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ path, body });
    if (path === "health") return Response.json({ ok: true, status: "ready", workflowId: "w" });
    if (path === "session") return Response.json({ sessionId: "s1" });
    if (path === "session/s1/end") {
      ended = true;
      return Response.json({ ok: true, sessionId: "s1", deliveryId: "close" });
    }
    const turnId = "t" + index++;
    const deliveryId = ended ? "close" : "d" + index;
    const scope = { turnId };
    const facts = [
      { type: "delivery.admitted", data: { deliveryId, source: { channel: "http" } } },
      ...(ended ? [] : [
        { type: "delivery.consumed", data: { deliveryId, turnId, parts: [] } },
        { type: "call.requested", scope, data: { callId: "c", owner: scope, capability: { kind: "tool", name: "lookup" } } },
        { type: "content.completed", scope, data: { kind: "result", partId: "p", phase: "reply", value } },
        { type: "content.completed", scope: { turnId: "foreign" }, data: { kind: "result", partId: "other", phase: "reply", value: { plan: { type: "foreign", props: {} } } } },
        { type: "turn.settled", data: { turnId, outcome: "completed", reply: ["p"] } },
      ]),
      { type: "delivery.settled", data: ended ? { deliveryId, outcome: "applied" } : { deliveryId, turnId, outcome } },
    ];
    const line = JSON.stringify({ at: "2026-01-01T00:00:00Z", facts });
    return new Response(line + "\n", { headers: {
      "content-type": "application/x-ndjson",
      "x-eve-session-id": "s1",
      "x-eve-delivery-id": deliveryId,
      "x-eve-stream-version": "27",
      "x-eve-stream-tail-index": String(Number(url.searchParams.get("startIndex") ?? 0) + 1),
    } });
  };
  const ctx: RuntimeCtx = {
    options: { mode: "attach", makeClient: (opts: EveClientOptions) => loadEveClient({ ...opts, fetch: transport }) },
    secret: (key) => key === "EVE_BASE_URL" ? origin : "fixture",
  };
  return { calls, runtime: createEveRuntime(ctx), ctx };
}

describe("installed service transport", () => {
  it("binds two renders, attaches by ID, scopes results and closes once", async () => {
    const { runtime, ctx, calls } = scenario();
    const h = await runtime.boot(ctx);
    const opened = await runtime.sessions.openSession(h);
    expect(opened.id).toBe("s1");
    expect(unwrap(await opened.facet.generate("First")).plan).toEqual(plan);
    const deltas = await Array.fromAsync(opened.facet.stream("Second"));
    expect(deltas.map((d) => d.kind)).toEqual(["tool-call", "final"]);
    const resumed = await runtime.sessions.resumeSession(h, opened.id);
    expect(unwrap(await resumed.facet.generate("Third")).plan).toEqual(plan);
    expect(calls.filter((c) => c.path === "session")).toHaveLength(1);
    expect(calls.filter((c) => c.body.outputSchema)).toHaveLength(3);
    await runtime.sessions.closeSession(resumed);
    await runtime.sessions.closeSession(resumed);
    expect(calls.filter((c) => c.path.endsWith("/end"))).toHaveLength(1);
    await expect(resumed.facet.generate("Closed")).rejects.toThrow("no longer open");
    await runtime.teardown(h);
  });

  it.each(["failed", "refused", "awaiting-input"])("rejects %s deliveries", async (outcome) => {
    const { runtime, ctx } = scenario(outcome);
    const h = await runtime.boot(ctx);
    const session = await runtime.sessions.resumeSession(h, "s1");
    await expect(session.facet.generate("Test")).rejects.toThrow("structured reply");
    await runtime.teardown(h);
  });

  it("rejects invalid nested nodes before projection", async () => {
    const { runtime, ctx } = scenario("handled", { plan: { ...plan, children: [{}] } });
    const h = await runtime.boot(ctx);
    const session = await runtime.sessions.resumeSession(h, "s1");
    await expect(session.facet.generate("Test")).rejects.toThrow("invalid structured plan");
    await runtime.teardown(h);
  });
});
