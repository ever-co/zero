/** 058 FR-004 and 059 FR-001/005. One private action, two runtime bindings. */
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { makeOutput, type AgentProvider, type ConversationControls } from "@ever-zero/core";
import { createConversationAction, createMemoryActionLedger } from "@ever-zero/runtime";
import { loadEveClient } from "@ever-zero/plugin-runtime-eve";
import { makeNativeRuntime, memorySessionStore } from "../../../packages/plugins/runtime-native/src/index.js";

const origin = "https://app.example.org";
const url = origin + "/conversations/support";
const owner = { tenantId: "team", principalId: "person" };

async function native(record: () => void): Promise<ConversationControls> {
  const agent: AgentProvider = {
    async generate() {
      record();
      return makeOutput({ plan: { type: "text", props: { text: "ready" } }, schema: z.unknown() });
    },
    async *stream(prompt, opts) { yield { kind: "final", output: await this.generate(prompt, opts) }; },
  };
  const runtime = makeNativeRuntime(agent, {
    store: memorySessionStore(),
    scope: () => ({ application: "support", tenant: owner.tenantId, principal: owner.principalId }),
  });
  const session = await runtime.sessions.openSession({ kind: "in-process" });
  return session.conversation;
}

async function service(record: () => void): Promise<ConversationControls> {
  const sessionId = "bound";
  const deliveryId = "receipt";
  const turnId = "turn";
  const partId = "text";
  const line = JSON.stringify({ at: "2026-01-01T00:00:00Z", facts: [
    { type: "delivery.admitted", data: { deliveryId, source: { channel: "http" } } },
    { type: "turn.started", data: { turnId, cause: { deliveryId }, follows: null } },
    { type: "delivery.consumed", data: { turnId, deliveryId, parts: [] } },
    { type: "content.completed", scope: { turnId }, data: { partId, kind: "text", value: "ready", phase: "reply" } },
    { type: "turn.settled", data: { turnId, outcome: "completed", reply: [partId] } },
    { type: "delivery.settled", data: { turnId, deliveryId, outcome: "handled" } },
  ] });
  const client = await loadEveClient({
    baseUrl: origin,
    fetch: async (_input, init) => {
      if (init?.method === "POST") {
        record();
        expect(JSON.parse(String(init.body))).toMatchObject({
          turnPolicy: "queue", idempotencyKey: expect.stringMatching(/^[a-f0-9]{64}$/),
        });
      }
      return new Response(line + "\n", { headers: {
        "content-type": "application/x-ndjson", "x-eve-session-id": sessionId,
        "x-eve-delivery-id": deliveryId, "x-eve-stream-version": "27", "x-eve-stream-tail-index": "1",
      } });
    },
  });
  return (await client.createSession(sessionId)).controls!;
}

it.each([["native", native], ["service", service]] as const)(
  "applies the same private action and receipt protocol to %s",
  async (_name, open) => {
    const record = vi.fn();
    const conversation = await open(record);
    let authorized = true;
    const invalidate = vi.fn();
    const audit = vi.fn();
    const receipts: string[] = [];
    const post = createConversationAction({
      binding: "support-session", url, action: "ask", ledger: createMemoryActionLedger(),
      authenticate: req => req.headers.get("x-test-user") === owner.principalId ?
        { ...owner, grants: authorized ? ["ask"] : [] } : null,
      verifyCsrf: token => token === "test-csrf",
      resolve: async actor => actor.principalId === owner.principalId && actor.tenantId === owner.tenantId
        ? conversation : undefined,
      audit, invalidate,
      accepted(_actor, id) { receipts.push(id); },
    });
    const send = (headers = {}, payload: unknown = { message: "question" }) => post(new Request(url, {
      method: "POST", headers: {
        "x-test-user": owner.principalId, "x-csrf-token": "test-csrf", origin,
        "idempotency-key": "operation", "content-type": "application/json", ...headers,
      },
      body: JSON.stringify(payload),
    }));
    expect((await send({ origin: "https://other.example.org" })).status).toBe(403);
    expect((await send({ "x-test-user": "other" })).status).toBe(401);
    expect((await send({ "x-csrf-token": "wrong" })).status).toBe(403);
    expect((await send({}, { message: "question", sessionId: "foreign" })).status).toBe(422);
    expect(record).not.toHaveBeenCalled();
    const replies = await Promise.all([send(), send()]);
    for (const reply of replies) {
      expect(reply.status).toBe(200);
      expect(reply.headers.get("cache-control")).toBe("private, no-store");
      expect(await reply.json()).toEqual({ data: { status: "completed", text: "ready" } });
    }
    expect((await send({}, { message: "different" })).status).toBe(409);
    authorized = false;
    expect((await send()).status).toBe(403);
    expect(receipts).toHaveLength(1);
    expect(await conversation.recover!(receipts[0]!)).toMatchObject({ status: "completed", text: "ready" });
    expect(record).toHaveBeenCalledOnce();
    expect(invalidate).toHaveBeenCalledOnce();
    expect(audit).toHaveBeenCalledOnce();
  },
);
