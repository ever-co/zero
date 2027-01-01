/** 067 FR-002–004. A browser transport over authenticated application requests. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { RuntimeHandle } from "@ever-zero/core";
import type { EveRuntimeProvider } from "@ever-zero/plugin-runtime-eve";
import { createConversationEndpoint, createMemoryActionLedger } from "@ever-zero/runtime";
import { actionTransport, createConversationStore } from "@ever-zero/plugin-conversation-client";
import { principal, reader } from "./library.js";

export async function browserScenario(runtime: EveRuntimeProvider, handle: RuntimeHandle) {
  const { sessions } = runtime;
  const session = await sessions.openSession(handle);
  const receipts = new Map<string, string[]>();
  const csrf = randomUUID();
  const origin = "https://library.invalid";
  const url = origin + "/ask";
  const endpoint = createConversationEndpoint({
    url, action: "ask", binding: randomUUID(), ledger: createMemoryActionLedger(),
    authenticate: () => principal() === "reader" ? {
      tenantId: "local", principalId: principal(), grants: ["ask", "ask.view", "ask.respond", "ask.upload", "ask.card"],
    } : null,
    verifyCsrf: token => token === csrf,
    card: {
      id: "progress",
      reader: (actor, turnId) => runtime.applicationData(session, {
        kind: "answer", turnId,
        authorize: ({ scope, action }) => action === "read" && scope.principal === actor.principalId &&
          scope.tenant === actor.tenantId && principal() === actor.principalId,
        validate: value => !!value && typeof value === "object" && "label" in value && value.label === "Answer ready",
      }),
    },
    uploads: {
      mediaTypes: ["text/plain"], maxBytes: 65_536,
      verify(actor, files) {
        return actor.principalId === "reader" && files.length === 1 &&
          new TextDecoder().decode(files[0]!.data) === "Approved local attachment";
      },
    },
    resolve: async () => (await sessions.resumeSession(handle, session.id)).conversation,
    receipts: async (_, operation) => receipts.get(operation),
    continued(_, operation, previous, next) {
      const chain = receipts.get(operation);
      assert(chain && chain.at(-1) === previous);
      chain.push(next);
    },
    accepted(actor, id) {
      assert(!receipts.has(actor.idempotencyKey));
      receipts.set(actor.idempotencyKey, [id]);
    },
    audit() {}, invalidate() {}, invalidateControl() {},
  });
  const transport = actionTransport({
    url, csrf: () => csrf, controls: ["view", "respond", "upload", "card"],
    fetch(request) {
      request.headers.set("origin", origin);
      return endpoint(request);
    },
  });
  const open = () => createConversationStore(transport, { pollMs: 180 });
  const original = open();
  const resumed = open();
  try {
    const operation = randomUUID();
    let seen = false;
    original.subscribe(() => {
      const current = original.getSnapshot();
      if (current.status === "running" && current.preview) {
        seen = true;
        original.detach();
      }
    });
    await original.send("slow-library", operation);
    assert(seen, "missing browser preview");
    assert.equal(original.getSnapshot().status, "detached");
    await reader.run("guest", () => resumed.resume(operation));
    assert.equal(resumed.getSnapshot().status, "denied");
    await resumed.resume(operation);
    assert.deepEqual(resumed.getSnapshot(), { status: "completed", operation, text: "Reading room open." });
    const card = (op: string) => transport.card!(op, new AbortController().signal);
    const ready = { status: "available", label: "Answer ready", completed: 1, total: 1 };
    assert.deepEqual(await card(operation), ready);
    await reader.run("guest", () => assert.rejects(card(operation)));
    await resumed.send("choose-library");
    const paused = resumed.getSnapshot();
    assert(paused.status === "awaiting-input");
    assert.deepEqual(await card(paused.operation), { status: "missing" });
    assert.deepEqual(await card(operation), ready);
    const prompt = paused.prompts[0];
    assert(prompt?.allowFreeform);
    assert.equal(prompt.prompt, "Which library?");
    await resumed.respond({ interactionId: prompt.id, text: "Central" });
    const final = resumed.getSnapshot();
    assert.equal(final.status, "completed");
    assert.equal(final.text, "Central selected.");
    assert.equal(receipts.size, 2);
    assert.equal(receipts.get(paused.operation)?.length, 2);
    const reconnected = open();
    await reconnected.resume(paused.operation);
    assert.deepEqual(reconnected.getSnapshot(), final);
    assert.deepEqual(await card(paused.operation), ready);
    console.log("Read private answer cards by operation across a pause and reconnect.");
    const upload = randomUUID();
    assert(reconnected.upload);
    const file = new File(["Approved local attachment"], "field.txt", { type: "text/plain" });
    await reconnected.upload("Check", [file], upload);
    assert.deepEqual(reconnected.getSnapshot(), { status: "completed", operation: upload, text: "local-ready" });
    const check = open();
    await reader.run("guest", () => check.resume(upload));
    assert.equal(check.getSnapshot().status, "denied");
    await check.resume(upload);
    assert.deepEqual(check.getSnapshot(), reconnected.getSnapshot());
    await reconnected.upload("Check", [file], upload);
    const view = await session.conversation?.inspect?.();
    assert.deepEqual(view?.turns.filter(turn => turn.files.length).map(turn => turn.files), [
      [{ filename: "field.txt", mediaType: "text/plain", size: file.size }],
    ]);
    assert(!JSON.stringify(view).includes("Approved local attachment"));
    check.dispose();
    reconnected.dispose();
    console.log("Delivered one private browser attachment and recovered it by operation key.");
    console.log("Reconnected a browser store to one service answer and resumed a question.");
  } finally {
    original.dispose();
    resumed.dispose();
    await sessions.closeSession(session);
  }
}
