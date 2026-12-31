/** 063 T024. Exercise a built service, including a deliberate worker restart. */
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { compareReceipts, type ConversationControls, type RuntimeCtx } from "@ever-zero/core";
import { createEveRuntime } from "@ever-zero/plugin-runtime-eve";
import { inventory } from "../program/inventory.js";

const project = new URL("../program/", import.meta.url);

function checkFiles(directory: string, expected: string[]) {
  const files = readdirSync(new URL(directory, project), { withFileTypes: true });
  assert(files.every(file => !file.isSymbolicLink()));
  assert.deepEqual(files.map(item => item.name).sort(), expected.sort(), "Review the changed service inventory");
}

checkFiles("agent/", ["agent.ts", "channels", "instructions.md", "tools"]);
checkFiles("agent/channels/", ["eve.ts"]);
checkFiles("agent/tools/", [...inventory.map(name => name + ".ts"), "program.ts"]);

const seed = randomUUID();
const ctx: RuntimeCtx = {
  trace: { emit() {} },
  options: {
    mode: "subprocess", localPort: 43119,
    codegen: { outDir: fileURLToPath(project) },
    readiness: { maxAttempts: 100, intervalMs: 500 },
  },
  secret: name => name === "EVE_ROUTE_AUTH_TOKEN" ? seed : undefined,
};

async function boot() {
  let principal = "reader";
  const runtime = createEveRuntime(ctx, {
    scope: () => ({ application: "program-check", tenant: "local", principal }),
    authorize: async actor => createHmac("sha256", seed).update(actor.principal).digest("base64url"),
  });
  const handle = await runtime.boot(ctx);
  return {
    open: () => runtime.sessions.openSession(handle),
    attach: (id: string) => runtime.sessions.resumeSession(handle, id),
    close: runtime.sessions.closeSession.bind(runtime.sessions),
    async asGuest(check: () => Promise<void>) {
      principal = "guest";
      try { await check(); } finally { principal = "reader"; }
    },
    stop: () => runtime.teardown(handle),
  };
}

const deadline = () => AbortSignal.timeout(45_000);

async function ask(controls: ConversationControls) {
  const answer = await controls.send("room-lookup", {
    idempotencyKey: "reading-room", policy: "queue", signal: deadline(),
  });
  assert.equal(answer.status, "awaiting-input");
  assert.equal(answer.interactions.length, 1);
  const prompt = answer.interactions[0]!;
  assert(prompt.id && prompt.turnId);
  return { receipt: answer.receipt, id: prompt.id, turnId: prompt.turnId };
}

async function suspend() {
  const worker = await boot();
  try {
    const session = await worker.open();
    const question = await ask(session.conversation!);
    return { sessionId: session.id, ...question };
  } finally {
    // Do not end the session. The next HTTP worker must resume the same pending question.
    await worker.stop();
  }
}

async function verify() {
  const saved = await suspend();
  const worker = await boot();
  try {
    const session = await worker.attach(saved.sessionId);
    const controls = session.conversation!;
    const restored = await controls.inspect!(deadline());
    assert.equal(restored.turns.length, 1);
    const first = restored.turns[0]!;
    assert.equal(first.status, "awaiting-input");
    assert.equal(first.turnId, saved.turnId);
    assert.deepEqual(first.receipts, [saved.receipt]);
    assert.equal(first.prompts?.[0]?.id, saved.id);
    assert.equal(first.prompts?.[0]?.prompt, "Which collection?");
    const answers = [{ interactionId: saved.id, text: "History" }];
    await worker.asGuest(async () => {
      await assert.rejects(controls.inspect!(deadline()));
      await assert.rejects(controls.respond(answers, deadline()));
    });
    const answer = await controls.respond(answers, deadline());
    assert.equal(answer.status, "completed");
    assert.equal(answer.text, "History desk 17 opens at 09:00.");
    const final = await controls.inspect!(deadline());
    assert.equal(final.turns.length, 1);
    assert.equal(final.turns[0]?.turnId, saved.turnId);
    assert.deepEqual(final.turns[0]?.pending, []);
    const receipts = [saved.receipt, answer.receipt];
    assert.deepEqual(final.turns[0]?.receipts, receipts);
    const fresh = (await worker.attach(saved.sessionId)).conversation!;
    assert.deepEqual(compareReceipts(final, await fresh.inspect!(deadline()), receipts), ["stable", "stable"]);
    assert.equal((await fresh.recover!(answer.receipt, deadline()))?.text, answer.text);
    await worker.close(session);

    for (const [message, expected] of [
      ["direct-ticket", "reading-64"],
      ["program-ticket", "Direct lookup required."],
    ] as const) {
      const current = await worker.open();
      const result = await current.conversation!.send(message, { signal: deadline() });
      assert.equal(result.status, "completed");
      assert.equal(result.text, expected);
      await worker.close(current);
    }

    const last = await worker.open();
    const pending = await ask(last.conversation!);
    await last.conversation!.cancel(pending.turnId);
    const signal = deadline();
    for (;;) {
      const turn = (await last.conversation!.inspect!(signal)).turns[0];
      assert.equal(turn?.turnId, pending.turnId);
      if (turn.status === "cancelled") {
        assert.deepEqual(turn.pending, []);
        assert(!turn.text);
        break;
      }
      assert(["awaiting-input", "running"].includes(turn.status));
      await delay(100, undefined, { signal });
    }
    await worker.close(last);
  } finally { await worker.stop(); }
}

await verify();
console.log("Restored the program, verified the authorized decision, checked direct access and cancelled a second turn.");
