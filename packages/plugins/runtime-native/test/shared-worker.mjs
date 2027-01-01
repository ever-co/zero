/** 062 FR-024. Called from the Rust integration test with a private temporary file. */
import assert from "node:assert/strict";
import { readFileSync, writeSync } from "node:fs";
import { once } from "node:events";
import { makeOutput, unwrap } from "@ever-zero/core";
import { makeNativeRuntime, sharedSqliteSessionStore } from "../src/index.ts";

const [, , mode, file, receipt, cursor] = process.argv;
const f = JSON.parse(readFileSync(new URL("../../../../docs/specs/062-rust-agent/shared-sessions-v1.json", import.meta.url), "utf8"));
const owner = { application: f.application, tenant: f.tenant, principal: f.principal };
const handle = { kind: "in-process" };
const store = await sharedSqliteSessionStore(file);
const files = [{ filename: f.file, mediaType: "text/plain", data: Buffer.from("\ufeff" + f.evidence) }];
const options = { idempotencyKey: "with-file" };
let calls = 0;
const output = () => makeOutput({
  plan: { type: "text", props: { text: f.answer } },
  schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
});

function host(policy = f.policy, principal = f.principal) {
  return makeNativeRuntime({
    async generate(prompt) {
      calls++;
      assert.equal(mode, "continue");
      const data = JSON.stringify(unwrap(prompt));
      assert.ok(data.includes(f.label) && data.includes("09:00"));
      return output();
    },
    async *stream() { throw new Error("Unexpected inference"); },
  }, {
    store, scope: () => ({ ...owner, principal }), interactions: {
      id: policy, ttlMs: 120000,
      request: ({ message }) => {
        if (message === "sign-in") return { kind: "sign-in", prompt: "Check account", connection: "library" };
        if (message === "budget") return { kind: "budget", prompt: "Permit more?", maxTokens: 25 };
        return { kind: "question", prompt: f.question };
      },
      validate: () => true,
    },
  }).sessions;
}

async function pause(id) {
  const wait = once(process.stdin, "data", { signal: AbortSignal.timeout(60000) });
  process.stdout.write(id + "\n");
  await wait;
  process.stdin.pause();
}

try {
  if (mode === "draft" || mode === "preview" || mode === "lost") {
    const draft = mode === "draft";
    let receipt;
    const admitted = Promise.withResolvers();
    const runtime = makeNativeRuntime({
      async generate(prompt) {
        calls++;
        if (calls === 1) await pause(await admitted.promise);
        else assert.ok(JSON.stringify(unwrap(prompt)).includes(f.amendment));
        return output();
      },
      async *stream() {
        calls++;
        yield { kind: "partial", patch: { partialPlan: { type: "text", props: { text: " \u0085\ufeff" } } } };
        yield { kind: "tool-call", name: "private" };
        yield { kind: "partial", patch: { partialPlan: { type: "text", props: { text: f.preview } } } };
        if (mode === "lost") {
          // Simulate process loss after a committed preview, before a final answer.
          writeSync(1, await admitted.promise);
          process.exit(0);
        }
        await pause(await admitted.promise);
        yield { kind: "final", output: output() };
      },
    }, {
      store, scope: () => owner, streamReplies: !draft,
      steering: draft ? { id: f.policy, repeatable: true, authorize: () => true } : undefined,
    });
    const { conversation } = await runtime.sessions.openSession(handle, f.session);
    const sent = await conversation.send(f.opening, { idempotencyKey: "first", onAccepted(id) { receipt = id; admitted.resolve(id); } });
    assert.equal(sent.status, draft ? "completed" : "cancelled");
    assert.equal(calls, draft ? 2 : 1);
    if (draft) {
      const result = await conversation.steer(receipt, f.amendment, { idempotencyKey: "edit" });
      assert.equal(result.text, f.answer);
      assert.notEqual(result.receipt, receipt);
      assert.equal(calls, 2);
    } else assert.equal(await conversation.recover(receipt), undefined);
  } else if (mode === "start") {
    const { conversation } = await host().openSession(handle, f.session);
    const pending = await conversation.send("sign-in", { idempotencyKey: "login" });
    assert.equal(pending.status, "awaiting-input");
    assert.equal(calls, 0);
    process.stdout.write(JSON.stringify({ receipt: pending.receipt, id: pending.interactions[0].id }));
  } else if (mode === "closed") {
    await assert.rejects(host().resumeSession(handle, f.session), /unavailable/);
  } else {
    await assert.rejects(host(f.policy, "visitor").resumeSession(handle, f.session), /unavailable/);
    const { conversation } = await host().resumeSession(handle, f.session);
    if (mode === "continue") {
      const pending = await conversation.attachments.send(f.message, files, options);
      assert.equal(pending.receipt, receipt);
      const input = [{ interactionId: pending.interactions[0].id, optionId: f.choice }];
      const mismatched = await host("revoked").resumeSession(handle, f.session);
      await assert.rejects(mismatched.conversation.respond(input), /Stale/);
      assert.equal((await mismatched.conversation.inspect()).turns[0].prompts, undefined);
      await assert.rejects(conversation.attachments.send(f.message, [
        { ...files[0], data: Buffer.from(f.evidence) },
      ], options), /conflict/);
      const done = await conversation.respond(input);
      assert.equal(done.text, f.answer);
      assert.equal(done.receipt, receipt);
      assert.deepEqual(await conversation.respond(input), done);
      assert.deepEqual(await conversation.attachments.send(f.message, files, options), done);
      assert.equal(calls, 1);
      const budget = await conversation.send("budget", { idempotencyKey: "more" });
      assert.equal(budget.status, "awaiting-input");
      process.stdout.write(budget.receipt);
    } else if (mode === "replay") {
      const [id, value] = JSON.parse(cursor);
      const decision = await conversation.respond([{ interactionId: id, optionId: value }]);
      assert.equal(decision.status, "completed");
      assert.equal(decision.receipt, receipt);
      assert.equal(decision.text, f.answer);
      assert.deepEqual(await conversation.recover(receipt), decision);
      await conversation.clear();
      assert.equal(await conversation.recover(receipt), undefined);
      assert.equal((await conversation.inspect()).turns.length, 0);
    } else if (mode === "interrupt") {
      const current = await conversation.progress(receipt);
      assert.equal(current.preview, f.preview);
      assert.equal(current.cursor, cursor);
      assert.equal(await conversation.progress(receipt, { after: cursor }), undefined);
      assert.equal(await conversation.recover(receipt), undefined);
      await conversation.cancel(receipt);
      assert.equal((await conversation.progress(receipt, { after: cursor })).status, "cancelled");
    } else throw new Error("Unknown test operation");
    if (mode !== "continue") assert.equal(calls, 0);
  }
} finally { store.close(); }
