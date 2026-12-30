/** 062 FR-020..024. Native-v1 persistence under real SQLite connections. */
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { makeOutput } from "@ever-zero/core";
import { makeNativeRuntime, sharedSqliteSessionStore, sqliteSessionStore, type NativeSessionStore } from "../src/index.js";
import { sharedFingerprints } from "../src/shared-codec.js";

const owner = { tenant: "north", application: "desk", principal: "reader" };
const handle = { kind: "in-process" } as const;
function host(store: NativeSessionStore, principal = "reader") {
  const generate = vi.fn(async () => makeOutput({
    plan: { type: "text", props: { text: "done" } },
    schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
  }));
  const runtime = makeNativeRuntime({ generate, async *stream() {} }, {
    scope: () => ({ ...owner, principal }), store,
  });
  return { generate, sessions: runtime.sessions };
}

it("keeps the existing native table separate and recovers a shared snapshot after restart", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-journal-"));
  const file = join(dir.path, "desk.db");
  const backup = join(dir.path, "copy.db");
  const original = await sqliteSessionStore(file);
  const shared = await sharedSqliteSessionStore(file);
  try {
    const { conversation } = await host(original).sessions.openSession(handle, "s");
    await conversation.send("other");
    const a = host(shared);
    await expect(a.sessions.resumeSession(handle, "s")).rejects.toThrow("unavailable");
    const thread = (await a.sessions.openSession(handle, "s")).conversation;
    const unkeyed = await thread.send("ask");
    const key = { idempotencyKey: "one" };
    const done = await thread.send("once", key);
    expect(done.status).toBe("completed");
    expect(a.generate).toHaveBeenCalledTimes(2);
    shared.snapshot(backup);
    expect(() => shared.snapshot(backup)).toThrow();
    const restored = await sharedSqliteSessionStore(backup);
    try {
      const b = host(restored);
      const resumed = (await b.sessions.resumeSession(handle, "s")).conversation;
      expect(await resumed.send("once", key)).toEqual(done);
      expect(await resumed.recover!(unkeyed.receipt)).toEqual(unkeyed);
      expect((await resumed.inspect!()).turns.map(t => t.message)).toEqual(["ask", "once"]);
      await expect(host(restored, "other").sessions.resumeSession(handle, "s")).rejects.toThrow("unavailable");
      expect(b.generate).not.toHaveBeenCalled();
      await resumed.clear();
      await expect(resumed.send("once", key)).rejects.toThrow("conflict");
      expect((await thread.inspect!()).turns).toHaveLength(2);
      expect((await conversation.inspect!()).turns).toHaveLength(1);
    } finally { restored.close(); }
  } finally { original.close(); shared.close(); }
});

it("checks host limits before admission and permits stricter settings", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-journal-"));
  const file = join(dir.path, "desk.db");
  const store = await sharedSqliteSessionStore(file);
  const agent = { async generate(): Promise<never> { throw new Error("unexpected generation"); }, async *stream() {} };
  try {
    for (const [field, n] of Object.entries(store.limits!)) {
      expect(() => makeNativeRuntime(agent, { store, scope: () => owner, limits: { [field]: n + 1 } }))
        .toThrow(field + " exceeds session store limit");
    }
    const runtime = makeNativeRuntime(agent, { store, scope: () => owner, limits: { maxMessageBytes: 4 } });
    const { conversation } = await runtime.sessions.openSession(handle, "s");
    await expect(conversation.send("\u0085")).rejects.toThrow("oversized message");
    await expect(conversation.send("longer")).rejects.toThrow("oversized message");
    expect((await conversation.inspect!()).turns).toHaveLength(0);
  } finally { store.close(); }
});

it("refuses stale writers, malformed versions and expired rows without falling back to an insert", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-journal-"));
  const file = join(dir.path, "desk.db");
  await expect(sharedSqliteSessionStore("relative.db")).rejects.toThrow("absolute");
  const left = await sharedSqliteSessionStore(file), right = await sharedSqliteSessionStore(file);
  const address = sharedFingerprints.address(owner, "s");
  try {
    const start = { version: 1, expiresAt: Date.now() + 60_000, ended: false, turns: [] };
    expect(left.compareAndSet(address, "s", 0, start)).toBe(true);
    expect(right.compareAndSet(address, "s", 0, start)).toBe(false);
    expect(right.compareAndSet(address, "s", 1, { ...start, version: 2 })).toBe(true);
    expect(left.compareAndSet(address, "s", 1, { ...start, version: 2, ended: true })).toBe(false);
    expect(() => left.compareAndSet(address, "s", 2, { ...start, version: 4 })).toThrow("revision");
    expect(left.compareAndSet(address, "s", 2, { ...start, version: 3, expiresAt: 1 })).toBe(false);
    expect(left.load(address, "s")?.version).toBe(2);

    const db = new DatabaseSync(file);
    try {
      const write = db.prepare("UPDATE ever_zero_agent_sessions_v1 SET record=?");
      const source = JSON.stringify({ revision: 2, ended: false, turns: [] });
      for (const data of [
        Buffer.from(source.replace("2", "3")), Buffer.from(source.replace("2", "-1")),
        Buffer.from(source.replace("{", '{"unknown":"private",')),
        Buffer.from(source.replace("{", '{"revision":2,')),
        Buffer.from(source.replace("[]", "[{}]")), Buffer.from([255]),
      ]) {
        write.run(data);
        expect(() => right.load(address, "s")).toThrow("Invalid shared session record");
        await expect(host(left).sessions.openSession(handle, "s")).rejects.toThrow("already exists");
      }
      write.run(Buffer.from('{"revision":2,"ended":false,"expires_at_ms":1,"turns":[]}'));
      await expect(host(left).sessions.resumeSession(handle, "s")).rejects.toThrow("unavailable");
    } finally { db.close(); }
  } finally { left.close(); right.close(); }
});

it("refuses altered pending evidence before validating or running an approval", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-journal-"));
  const file = join(dir.path, "desk.db");
  const store = await sharedSqliteSessionStore(file);
  const db = new DatabaseSync(file);
  const validate = vi.fn(() => true);
  try {
    const runtime = makeNativeRuntime({ async generate() { throw new Error("unexpected generation"); }, async *stream() {} }, {
      store, scope: () => owner, interactions: {
        id: "p", ttlMs: 60000, request: () => ({ kind: "approval", prompt: "Continue?" }), validate,
      },
    });
    const { conversation } = await runtime.sessions.openSession(handle, "s");
    const pending = await conversation.attachments!.send("read", [
      { filename: "note.txt", data: Buffer.from("east"), mediaType: "text/plain" },
    ], { idempotencyKey: "file" });
    const original = Buffer.from(db.prepare("SELECT record FROM ever_zero_agent_sessions_v1").get()!.record as Uint8Array).toString();
    const modified = original.replace('"text":"east"', '"text":"west"');
    expect(modified).not.toBe(original);
    db.prepare("UPDATE ever_zero_agent_sessions_v1 SET record=?").run(Buffer.from(modified));
    await expect(conversation.respond([{ interactionId: pending.interactions[0]!.id, optionId: "approve" }]))
      .rejects.toThrow("Invalid shared session record");
    expect(validate).not.toHaveBeenCalled();
  } finally { db.close(); store.close(); }
});
