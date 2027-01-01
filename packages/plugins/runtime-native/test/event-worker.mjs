/** 059 FR-014–016. Separate Node producer and subscriber for the Rust integration suite. */
import assert from "node:assert/strict";
import { writeSync } from "node:fs";
import { Database } from "node:sqlite";
import { bindSessionHook, journaledSqliteSessionStore, makeNativeRuntime } from "../dist/index.js";
import { sqliteRecords } from "../dist/records.js";

const [, , file, mode] = process.argv;
const scope = { application: 'desk "東"', tenant: "north", principal: "reader 📘" };
const sessionId = "loan";
const source = await journaledSqliteSessionStore(file);
const handle = { kind: "in-process" };
const db = new Database(file);
const records = sqliteRecords(db, "subscribers");
try {
  const { sessions } = makeNativeRuntime({
    async generate() { throw new Error("Should not run"); },
    async *stream() {},
  }, {
    store: source, scope: () => scope,
    interactions: {
      id: "review", ttlMs: 120000, request: () => ({ kind: "approval", prompt: "private" }),
      validate: () => true,
    },
  });
  if (mode === "data-start" || mode === "data-check") {
    const { conversation } = mode === "data-start" ? await sessions.openSession(handle, sessionId)
      : await sessions.resumeSession(handle, sessionId);
    if (mode === "data-start") {
      const waiting = await conversation.send("Check", { idempotencyKey: "review" });
      assert.equal(waiting.status, "awaiting-input");
    }
    const turnId = conversation.transcript().activeTurnId;
    assert(turnId);
    const options = { records, turnId, kind: "report", authorize: () => true,
      validate: value => value !== null && typeof value === "object" };
    const feed = conversation.data(options);
    if (mode === "data-start") {
      await feed.emit({ key: "attempt", id: "index", expected: 0,
        value: { title: "進行中 📘", ratio: 0.125, normalized: -0 } });
      // Drop the reply. A worker in another language retries the original key.
      process.exit(0);
    }
    const complete = { key: "finish", id: "index", expected: 1, value: { ratio: 1, title: "Done" } };
    assert.deepEqual(await feed.emit(complete), { sequence: 3, replayed: true });
    assert.deepEqual(await feed.items(), [
      { sequence: 2, value: ["note", 1.25, null] },
      { sequence: 3, id: "index", value: complete.value },
    ]);
    await assert.rejects(feed.emit({ ...complete, key: "late" }), { code: "conflict" });
    assert.equal((await conversation.data({ ...options, turnId: undefined }).read()).tail, 0);
    await feed.emit({ key: "receipt", value: { verified: true } });
    assert.equal(source.readEvents(scope, sessionId).tail, 3);
    assert.equal(conversation.transcript().activeTurnId, turnId);
  } else if (mode === "open") {
    const session = await sessions.openSession(handle, sessionId);
    const question = await session.conversation.send("private message", { idempotencyKey: "first" });
    assert.equal(question.status, "awaiting-input");
    assert.equal(source.readEvents(scope, sessionId).tail, 3);
  } else if (mode === "follow" || mode === "retry-follow") {
    const { conversation } = await sessions.resumeSession(handle, sessionId);
    const poll = bindSessionHook({
      scope, sessionId, name: "check", source, records, authorize: () => true,
      async handle(event, deliveryKey) {
        if (event.kind !== "turn.completed") return "ack";
        const result = await conversation.continueAfter({
          name: "check", event, deliveryKey, message: "Check the index", throughTurn: 3, authorize: () => true,
        });
        if (mode === "follow") {
          assert.equal(event.turn, 1);
          assert.equal(result.status, "awaiting-input");
          writeSync(1, deliveryKey);
          return "retry";
        }
        assert.equal(event.turn, 2);
        assert.equal(result, undefined);
        writeSync(1, deliveryKey);
        return "ack";
      },
    });
    if (mode === "follow") {
      assert.equal(await poll(), "ack");
      assert.equal(await poll(), "ack");
      assert.equal(await poll(), "retry");
    } else {
      assert.equal(await poll(), "ack");
      const interactionId = conversation.transcript().interaction.id;
      const denied = await conversation.respond([{ interactionId, optionId: "deny" }]);
      assert.equal(denied.status, "cancelled");
    }
  } else if (mode === "finish") {
    const session = await sessions.resumeSession(handle, sessionId);
    assert.deepEqual(source.readEvents(scope, sessionId, 3).events.map(event => event.kind),
      ["input.closed", "turn.completed"]);
    await session.conversation.clear();
    await sessions.closeSession(session);
  } else {
    const poll = bindSessionHook({
      scope, sessionId, name: "audit", source, records, authorize: () => true,
      handle(event, operation) {
        if (mode === "lost") {
          assert.equal(event.sequence, 2);
          // Simulate process loss immediately after the destination records the effect.
          writeSync(1, operation);
          process.exit(0);
        }
        assert.equal(mode, "ack");
        assert.equal(event.sequence, 3);
        writeSync(1, operation);
        return "ack";
      },
    });
    assert.equal(await poll(), mode === "idle" ? "idle" : "ack");
  }
} finally {
  source.close();
  db.close();
}
