/** 056 FR-001–004, 059 FR-001. Real service and client, deterministic model. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { unwrap, type RuntimeCtx } from "@ever-zero/core";
import { createEveRuntime } from "@ever-zero/plugin-runtime-eve";

const token = randomUUID();
const ctx: RuntimeCtx = {
  options: {
    mode: "subprocess",
    codegen: { outDir: fileURLToPath(new URL("../", import.meta.url)) },
    readiness: { maxAttempts: 100, intervalMs: 500 },
  },
  secret: name => name === "EVE_ROUTE_AUTH_TOKEN" ? token : undefined,
};

const runtime = createEveRuntime(ctx);
const handle = await runtime.boot(ctx);
try {
  const session = await runtime.sessions.openSession(handle);
  assert(session.conversation);
  const receipts: string[] = [];
  assert(session.conversation.attachments);
  const bytes = new TextEncoder().encode("Approved local attachment");
  const reply = await session.conversation.attachments.send("Check", [
    { filename: "note.txt", mediaType: "text/plain", data: bytes },
  ], {
    idempotencyKey: "once", onAccepted(id) { receipts.push(id); },
  });
  assert.equal(reply.status, "completed");
  assert.equal(reply.text, "local-ready");
  assert.deepEqual(receipts, [reply.receipt]);
  const resumed = await runtime.sessions.resumeSession(handle, session.id);
  const saved = await resumed.conversation?.recover?.(reply.receipt);
  assert.equal(saved?.text, reply.text);
  const journal = await resumed.conversation?.inspect?.();
  assert(journal);
  assert.equal(journal.ended, false);
  assert.equal(journal.turns.length, 1);
  const [first] = journal.turns;
  assert(first);
  assert.equal(first.status, "completed");
  assert.deepEqual(first.receipts, receipts);
  assert.equal(first.message, "Check");
  assert.equal(first.text, reply.text);
  assert.deepEqual(first.files, [{ filename: "note.txt", mediaType: "text/plain", size: bytes.length }]);
  assert.equal(journal.usage?.inputTokens, 10);
  assert.equal(journal.usage.outputTokens, 1);
  console.log("Inspected one attachment, committed text and aggregate usage.");
  await runtime.sessions.closeSession(resumed);
  console.log("Conversation completed, recovered and closed.");
  const output = await runtime.requestFacet(handle).generate("Render the local page");
  assert.deepEqual(unwrap(output).plan, { type: "Page", props: { label: "local" } });
  console.log("Received a structured plan from an isolated render.");
} finally {
  await runtime.teardown(handle);
}
