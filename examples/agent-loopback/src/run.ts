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
  const reply = await session.conversation.send("Check", {
    idempotencyKey: "once", onAccepted(id) { receipts.push(id); },
  });
  assert.equal(reply.status, "completed");
  assert.equal(reply.text, "local-ready");
  assert.deepEqual(receipts, [reply.receipt]);
  const resumed = await runtime.sessions.resumeSession(handle, session.id);
  const saved = await resumed.conversation?.recover?.(reply.receipt);
  assert.equal(saved?.text, reply.text);
  await runtime.sessions.closeSession(resumed);
  console.log("Conversation completed, recovered and closed.");
  const output = await runtime.requestFacet(handle).generate("Render the local page");
  assert.deepEqual(unwrap(output).plan, { type: "Page", props: { label: "local" } });
  console.log("Received a structured plan from an isolated render.");
} finally {
  await runtime.teardown(handle);
}
