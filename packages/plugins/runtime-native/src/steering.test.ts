/** 074. Same admission cases as the Rust host. No provider traffic leaves these tests. */
import { readFileSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { makeOutput, type AgentProvider, type ConversationReply } from "@ever-zero/core";
import { makeNativeRuntime, memorySessionStore, sqliteSessionStore, type NativeSessionStore } from "./index.js";

const cases: {
  opening: string; edits: string[]; overflow: string; joint: string; answer: string; late: string;
  limits: [string, string, number, boolean][];
} = JSON.parse(readFileSync(new URL("../../../../docs/specs/074-turn-steering/cases-v1.json", import.meta.url), "utf8"));
const owner = { application: "desk", tenant: "north", principal: "reader" };
const handle = { kind: "in-process" } as const;

function answer(text: string) {
  return makeOutput({
    plan: { type: "text", props: { text } },
    schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function setup(store: NativeSessionStore, id = "rules-v1") {
  const grant = { allowed: true, caller: owner };
  const pending = deferred<string>();
  const entered = deferred<AbortSignal>();
  const messages: string[] = [];
  const agent: AgentProvider = {
    async generate(prompt, options) {
      messages.push(String(typeof prompt === "string" ? prompt : prompt.intent));
      if (messages.length === 1) {
        entered.resolve(options!.signal!);
        // Deliberately ignore cancellation until the test releases this old response.
        return answer(await pending.promise);
      }
      return answer(cases.answer);
    },
    async *stream() { throw new Error("No previews"); },
  };
  const steering = {
    id, repeatable: true as const, authorize: vi.fn(({ message }: { message: string }) =>
      grant.allowed && !message.includes("denied")),
  };
  const options = { store, scope: () => grant.caller, steering };
  const runtime = makeNativeRuntime(agent, options);
  return { runtime, grant, agent, options, messages, entered: entered.promise, finish: pending.resolve };
}

it.each(["memory", "sqlite"])("rejects stale drafts across workers and restarts with %s", async kind => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-steering-"));
  const file = join(dir.path, "db");
  const shared = memorySessionStore();
  const connect = () => kind === "memory" ? shared : sqliteSessionStore(file);
  const a = await connect(), b = await connect();
  const host = setup(a), other = setup(b);
  const session = await host.runtime.sessions.openSession(handle, "desk");
  const first = session.conversation;
  const second = (await other.runtime.sessions.resumeSession(handle, session.id)).conversation;
  const send = () => first.send(cases.opening, { idempotencyKey: "opening" });
  const result = send();
  const stale = await host.entered;
  const target = first.transcript().activeTurnId!;
  expect(first.behavior?.steer).toBe(true);
  await expect(second.compact()).rejects.toThrow("unfinished");
  await expect(second.steer!("wrong", "change", { idempotencyKey: "x" })).rejects.toThrow("matching");
  await expect(second.steer!(target, "denied", { idempotencyKey: "x" })).rejects.toThrow("denied");
  await expect(second.steer!(target, "change", { idempotencyKey: "opening" })).rejects.toThrow("conflict");
  const wrong = setup(b, "rules-v2");
  const foreign = (await wrong.runtime.sessions.resumeSession(handle, session.id)).conversation;
  await expect(foreign.steer!(target, "change", { idempotencyKey: "x" })).rejects.toThrow("matching");
  other.grant.caller = { ...owner, tenant: "else" };
  await expect(second.steer!(target, "change", { idempotencyKey: "x" })).rejects.toThrow("unavailable");
  other.grant.caller = owner;
  const receipts: string[] = [];
  const updates: Promise<ConversationReply>[] = [];
  for (const [i, text] of cases.edits.entries()) {
    const options = { idempotencyKey: "edit-" + i, onAccepted(r: string) { receipts.push(r); } };
    updates.push(i ? second.steer!(target, text, options) : second.send(text, { ...options, policy: "steer" }));
  }
  expect(receipts).toHaveLength(4);
  expect(new Set([target, ...receipts]).size).toBe(5);
  await expect(second.steer!(target, cases.overflow, { idempotencyKey: "extra" })).rejects.toThrow("limit");
  await expect(second.steer!(target, "changed", { idempotencyKey: "edit-0" })).rejects.toThrow("conflict");
  expect(await second.progress!(receipts[0]!)).toMatchObject({ status: "running", preview: undefined });
  const replies = await Promise.all([result, ...updates]);
  expect(stale.aborted).toBe(true);
  host.finish(cases.late);
  expect(replies.map(r => r.receipt)).toEqual([target, ...receipts]);
  expect(replies.every(r => r.status === "completed" && r.text === cases.answer)).toBe(true);
  expect(host.messages).toHaveLength(2);
  expect(host.messages[1]).toContain(JSON.stringify(cases.joint));
  expect(other.messages).toEqual([]);
  expect((await first.inspect!()).turns).toMatchObject([{
    turnId: target, message: cases.joint, text: cases.answer, receipts: [target, ...receipts],
  }]);
  expect(await send()).toEqual(replies[0]);
  if (kind === "sqlite") { a.close(); b.close(); }
  const store = await connect();
  const reopened = setup(store);
  const saved = (await reopened.runtime.sessions.resumeSession(handle, session.id)).conversation;
  expect(await saved.recover!(receipts[0]!)).toEqual(replies[1]);
  expect(await saved.steer!(target, cases.edits[0]!, { idempotencyKey: "edit-0" })).toEqual(replies[1]);
  await expect(saved.send("new", { idempotencyKey: "edit-0" })).rejects.toThrow("conflict");
  const fresh = makeNativeRuntime({
    async generate() { return answer("recent answer"); },
    async *stream() {},
  }, { ...reopened.options, limits: { contextTurns: 1 } });
  const control = (await fresh.sessions.resumeSession(handle, session.id)).conversation;
  await control.compact();
  expect(await saved.recover!(receipts[0]!)).toEqual(replies[1]);
  const recent = await control.send("recent", { idempotencyKey: "recent" });
  await control.compact();
  expect(saved.transcript()).toMatchObject({ cursor: 2, turns: [{ message: "recent" }] });
  expect(await saved.recover!(recent.receipt!)).toEqual(recent);
  expect(await saved.recover!(target)).toBeUndefined();
  expect(await saved.recover!(receipts[0]!)).toBeUndefined();
  await expect(saved.steer!(target, cases.edits[0]!, { idempotencyKey: "edit-0" })).rejects.toThrow("conflict");
  await saved.clear();
  expect(await saved.recover!(receipts[0]!)).toBeUndefined();
  await expect(saved.steer!(target, cases.edits[0]!, { idempotencyKey: "edit-0" })).rejects.toThrow("conflict");
  expect(reopened.messages).toEqual([]);
  store.close();
});

it("cannot bypass a steering policy by raising the general message limit", async () => {
  const { agent, options } = setup(memorySessionStore());
  const runtime = makeNativeRuntime(agent, { ...options, limits: { maxMessageBytes: 16_384 } });
  const session = (await runtime.sessions.openSession(handle)).conversation;
  const oversized = () => session.send("é".repeat(4097), { idempotencyKey: "opening" });
  await expect(async () => oversized()).rejects.toThrow("oversized");
  expect(session.transcript()).toMatchObject({ turns: [], cursor: 0 });
  const refused = await session.send("denied", { idempotencyKey: "opening" });
  expect(refused.status).toBe("failed");
  expect(options.steering.authorize).toHaveBeenCalledOnce();
});

it("bounds combined UTF-8 input before applying a correction", async () => {
  for (const [initial, term, count, accepted] of cases.limits) {
    const host = setup(memorySessionStore());
    const session = (await host.runtime.sessions.openSession(handle)).conversation;
    const running = session.send(initial);
    await host.entered;
    const amend = session.steer!(session.transcript().activeTurnId!, term.repeat(count), { idempotencyKey: "k" });
    host.finish(cases.late);
    if (accepted) expect((await amend).text).toBe(cases.answer);
    else await expect(amend).rejects.toThrow();
    expect((await running).text).toBe(accepted ? cases.answer : cases.late);
  }
});

it("respects revocation, turn cancellation and detached delivery journals", async () => {
  for (const action of ["cancel", "revoke", "detach"]) {
    const host = setup(memorySessionStore());
    const session = (await host.runtime.sessions.openSession(handle)).conversation;
    const running = session.send("initial");
    await host.entered;
    const target = session.transcript().activeTurnId!;
    const disconnect = new AbortController();
    let receipt!: string;
    const edit = session.steer!(target, "change", {
      idempotencyKey: "correction", signal: disconnect.signal, onAccepted(id) { receipt = id; },
    });
    if (action === "cancel") await session.cancel(target);
    if (action === "revoke") host.grant.allowed = false;
    if (action === "detach") disconnect.abort();
    host.finish(cases.late);
    if (action === "cancel") expect((await edit).status).toBe("cancelled");
    else await expect(edit).rejects.toThrow();
    expect((await running).status).toBe(action === "cancel" ? "cancelled" : action === "revoke" ? "failed" : "completed");
    expect((await session.recover!(receipt))?.text).toBe(action === "detach" ? cases.answer : undefined);
  }
});

it("keeps effectful configurations out of the repeatable generation path", async () => {
  const { agent, options } = setup(memorySessionStore());
  const interactions = { id: "approval", ttlMs: 60_000, request: () => null, validate: () => true };
  expect(() => makeNativeRuntime(agent, { ...options, interactions })).toThrow("repeatable");
  expect(() => makeNativeRuntime(agent, { ...options, streamReplies: true })).toThrow("repeatable");
  expect(() => makeNativeRuntime(agent, { ...options, composition: {} as never })).toThrow("repeatable");
  const host = setup(memorySessionStore());
  const controls = (await host.runtime.sessions.openSession(handle)).conversation;
  const send = controls.attachments!.send("read", [{ filename: "a.txt", mediaType: "text/plain", data: Buffer.of(65) }]);
  await host.entered;
  await expect(controls.send("correct", { policy: "steer", idempotencyKey: "k" })).rejects.toThrow("matching");
  host.finish("read");
  await send;
});

it("checks session expiry and the caller again before releasing a late answer", async () => {
  for (const action of ["expire", "switch"]) {
    const host = setup(memorySessionStore());
    const session = (await host.runtime.sessions.openSession(handle)).conversation;
    const running = session.send("initial");
    await host.entered;
    const target = session.transcript().activeTurnId!;
    const clock = vi.spyOn(Date, "now");
    try {
      if (action === "expire") clock.mockReturnValue(Date.now() + 86_400_001);
      else host.grant.caller = { ...owner, principal: "different" };
      await expect(session.steer!(target, "change", { idempotencyKey: "x" })).rejects.toThrow("unavailable");
      host.finish("late");
      await expect(running).rejects.toThrow("unavailable");
    } finally { clock.mockRestore(); }
  }
});

it("denies a broken authorization rule without disclosing the error or consuming the key", async () => {
  const host = setup(memorySessionStore());
  const session = (await host.runtime.sessions.openSession(handle)).conversation;
  const running = session.send("initial");
  await host.entered;
  const amend = () => session.steer!(session.transcript().activeTurnId!, "change", { idempotencyKey: "x" });
  host.options.steering.authorize.mockImplementationOnce(() => { throw new Error("private diagnostic"); });
  await expect(amend()).rejects.toThrow(/^Steering denied$/);
  const retry = amend();
  host.finish("late");
  expect((await running).text).toBe(cases.answer);
  expect((await retry).text).toBe(cases.answer);
});
