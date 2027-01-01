/** 059 T005. Run the reading desk contract with the selected session provider. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ConversationControls, RuntimeHandle, Session, SessionFacet } from "@ever-zero/core";
import { createConversationAction, createMemoryActionLedger, evaluateConversations, sessionEvaluationTarget,
  traceConversation, type Telemetry } from "@ever-zero/runtime";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";
import { z } from "zod";
import { library, localAnswers, principal, reader } from "./library.js";

const origin = "https://library.invalid";
const names = ["alice", "bob"] as const;
const person = z.enum(names);
const file = new URL("../../../docs/specs/059-agent-operations/reading-desk-v1.json", import.meta.url);
const steps = z.array(z.strictObject({
  path: z.enum(["/", "/desk", "/ask"]), reader: person.nullish(),
  accept: z.string().optional(), csrf: person.optional(), message: z.string().optional(),
  status: z.number(), answer: z.string().optional(),
  include: z.array(z.string()).default([]), exclude: z.array(z.string()).default([]),
})).length(17).parse(JSON.parse(readFileSync(file, "utf8")));

export async function verifyMemory(sessions: SessionFacet, handle: RuntimeHandle) {
  const { question, cases } = z.strictObject({
    question: z.string(),
    cases: z.array(z.strictObject({ actor: z.enum(["reader", "guest"]), answer: z.string() })).length(2),
  }).parse(JSON.parse(readFileSync(new URL(
    "../../../docs/specs/064-scoped-recall/reading-preference-v1.json", import.meta.url), "utf8")));
  for (const { actor, answer } of cases) {
    await reader.run(actor, async () => {
      const session = await sessions.openSession(handle);
      try {
        const { conversation } = session;
        assert(conversation);
        const send = async () => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            // Exercise the default streaming transport. A caller signal can change its mode.
            return await Promise.race([
              conversation.send(question, { idempotencyKey: "reading-preference" }),
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error("Reading preference delivery timed out")), 30_000);
              }),
            ]);
          } finally { clearTimeout(timer); }
        };
        const reply = await send();
        assert.equal(reply.text, answer);
        const repeated = await send();
        assert.equal(repeated.text, answer);
        assert.equal(repeated.receipt, reply.receipt);
      } finally { await sessions.closeSession(session); }
    });
  }
  console.log("Verified private recall, guest isolation and duplicate recovery.");
}

export async function nativeScenario() {
  const store = memorySessionStore();
  const native = makeNativeRuntime(localAnswers, {
    store, scope: () => ({ application: "library", tenant: "central", principal: principal() }),
  });
  const handle = await native.boot({ options: {}, secret: () => undefined });
  try {
    await native.attach(handle);
    await verifyMemory(native.sessions, handle);
    await scenario(native.sessions, handle);
  } finally {
    await native.teardown(handle);
    store.close();
  }
}

export async function scenario(sessions: SessionFacet, handle: RuntimeHandle) {
  const dataset: unknown = JSON.parse(readFileSync(new URL(
    "../../../docs/specs/059-agent-operations/conversation-cases-v1.json", import.meta.url), "utf8"));
  const expected: unknown = JSON.parse(readFileSync(new URL(
    "../../../docs/specs/059-agent-operations/conversation-report-v1.json", import.meta.url), "utf8"));
  const report = await reader.run("alice", () =>
    evaluateConversations(dataset, sessionEvaluationTarget(sessions, handle)));
  assert.deepEqual(report, expected);
  console.log("Matched two passing cases and one deliberate conversation regression.");
  const controls = new Map<string, ConversationControls>();
  const owners = new Map<string, Session>();
  const csrf = new Map<string, string>();
  const credentials = new Map<string, string>();
  const receipts = new Map<string, string>();
  const app = library(controls);
  const traces: { name: string; attributes: Record<string, unknown> }[] = [];
  const telemetry: Telemetry = {
    startSpan(name) {
      const attributes: Record<string, unknown> = {};
      return {
        setAttribute(key, value) { attributes[key] = value; },
        recordException() { attributes.exception = true; },
        end() { traces.push({ name, attributes }); },
      };
    },
  };

  const ask = createConversationAction({
    url: origin + "/ask", action: "ask", binding: randomUUID(), ledger: createMemoryActionLedger(),
    authenticate() {
      const owner = reader.getStore();
      return owner && owners.has(owner) ? { tenantId: "central", principalId: owner, grants: ["ask"] } : null;
    },
    verifyCsrf: (token, actor) => token === csrf.get(actor.principalId),
    resolve: async actor => controls.get(actor.principalId),
    audit: event => assert.equal(event.principalId, principal()),
    accepted: (actor, id) => {
      assert(!receipts.has(actor.principalId), "the retry repeated delivery");
      receipts.set(actor.principalId, id);
    },
    invalidate: async () => { await app.invalidate({ cause: "data", routes: ["/desk"] }); },
  });
  function handleRequest(request: Request) {
    const auth = request.headers.get("authorization");
    const owner = names.find(name => auth === credentials.get(name));
    return reader.run(owner ?? "", async () => {
      if (request.url === origin + "/ask") return ask(request);
      const response = await app.handle(request);
      if (owner && response.ok && request.url === origin + "/desk") {
        response.headers.set("x-csrf-token", csrf.get(owner)!);
      }
      return response;
    });
  }

  try {
    for (const name of names) {
      const session = await reader.run(name, () => sessions.openSession(handle));
      owners.set(name, session);
      assert(session.conversation?.inspect);
      controls.set(name, traceConversation(session.conversation, telemetry));
      csrf.set(name, randomUUID());
      credentials.set(name, "Bearer " + randomUUID());
    }
    const before = await app.exportStatic(["/"]);
    const tokens = new Map<string, string>();
    for (const step of steps) {
      const headers = new Headers();
      if (step.reader) headers.set("authorization", credentials.get(step.reader)!);
      if (step.accept) headers.set("accept", step.accept);
      const post = step.path === "/ask";
      if (post) {
        const token = tokens.get(step.csrf!);
        assert(token);
        headers.set("x-csrf-token", token);
        headers.set("origin", origin);
        headers.set("content-type", "application/json");
        headers.set("idempotency-key", "k1");
      }
      const result = await handleRequest(new Request(origin + step.path, {
        method: post ? "POST" : "GET", headers,
        body: post ? JSON.stringify({ message: step.message }) : undefined,
      }));
      assert.equal(result.status, step.status, step.path + " for " + (step.reader ?? "anonymous"));
      assert.equal(result.headers.get("cache-control"), step.path === "/" ? "no-cache" : "private, no-store");
      if (step.path === "/") assert(!result.headers.has("x-csrf-token"));
      if (step.path === "/desk" && step.reader && result.ok) {
        const token = result.headers.get("x-csrf-token");
        assert(token);
        tokens.set(step.reader, token);
      }
      if (result.ok && step.accept) assert.equal(result.headers.get("content-type")?.split(";")[0], step.accept);
      const body = await result.text();
      if (step.answer) assert.deepEqual(JSON.parse(body), { data: { status: "completed", text: step.answer } });
      for (const item of step.include) assert(body.includes(item), "missing " + item);
      for (const item of step.exclude) assert(!body.includes(item), "unexpected " + item);
    }
    assert.equal(receipts.size, names.length);
    assert.deepEqual(traces.filter(s => s.name === "conversation.send"),
      names.map(() => ({ name: "conversation.send", attributes: { outcome: "completed" } })));
    assert(traces.some(s => s.name === "conversation.inspect"));
    for (const item of ["private-marker", ...names, ...tokens.values(), ...receipts.values()]) {
      assert(!JSON.stringify(traces).includes(item));
    }
    await assert.rejects(app.exportStatic(["/", "/desk"]));
    const after = await app.exportStatic(["/"]);
    assert.deepEqual(after, before);
    for (const item of ["private-marker", "/desk", ...names, ...tokens.values()]) {
      assert(!JSON.stringify(after).includes(item));
    }
  } finally {
    for (const [name, session] of owners) await reader.run(name, () => sessions.closeSession(session));
  }
}
