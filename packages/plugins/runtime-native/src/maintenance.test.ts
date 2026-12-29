/** 059 FR-006. No active callbacks or credentials enter a release snapshot. */
import { mkdtempDisposableSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { makeOutput, type Prompt } from "@ever-zero/core";
import { createCallbackGate, makeNativeRuntime, sqliteSessionStore, type NativeInteractionPolicy } from "./index.js";

const scope = { tenant: "org", application: "desk", principal: "reader" };
const handle = { kind: "in-process" } as const;

it("drains in-flight callbacks exactly once and stays closed when the caller stops waiting", async () => {
  const gate = createCallbackGate();
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const result = gate.run(async () => { await waiting; throw new Error("failed"); });
  const completed = vi.fn();
  const drained = gate.drain().then(completed);
  await expect(gate.drain(AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
  await expect(gate.run(() => "late")).rejects.toThrow("draining");
  expect(completed).not.toHaveBeenCalled();
  release();
  await expect(result).rejects.toThrow("failed");
  await drained;
  expect(completed).toHaveBeenCalledOnce();
  await gate.drain();
});

it("drains detached work, restores a private snapshot and fences expired, ended and foreign reads", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-restore-"));
  const file = (name: string) => join(dir.path, name);
  let release!: () => void, admission!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const accepted = new Promise<void>(resolve => { admission = resolve; });
  const generate = vi.fn(async (_prompt: Prompt) => {
    await waiting;
    return makeOutput({
      plan: { type: "text", props: { text: "done" } },
      schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
    });
  });
  const policy: NativeInteractionPolicy = {
    id: "v1", ttlMs: 60_000, request: ctx => ctx.message === "review"
      ? { kind: "approval", prompt: "Proceed?" } : null,
    validate: () => true,
  };
  let owner = scope;
  const agent = { generate, async *stream() {} };
  const store = await sqliteSessionStore(file("original"));
  const first = makeNativeRuntime(agent, { scope: () => owner, store, interactions: policy });
  const active = await first.sessions.openSession(handle, "open");
  const paused = await first.sessions.openSession(handle, "wait");
  const prompt = await paused.conversation.send("review");
  const ended = await first.sessions.openSession(handle, "ended");
  await first.sessions.closeSession(ended);
  const old = makeNativeRuntime(agent, { store, scope: () => scope, limits: { lifetimeMs: 500 } });
  await old.sessions.openSession(handle, "old");
  await old.drain();
  owner = { ...scope, tenant: "other" };
  await expect(first.sessions.resumeSession(handle, "open")).rejects.toThrow("unavailable");
  owner = scope;
  const controller = new AbortController();
  const key = { idempotencyKey: "once" };
  const pending = active.conversation.send("hello", { ...key, signal: controller.signal, onAccepted: admission });
  await accepted;
  controller.abort();
  await expect(pending).rejects.toThrow();
  const finished = vi.fn();
  const drained = first.drain().then(finished);
  await expect(first.sessions.openSession(handle, "later")).rejects.toThrow("draining");
  await expect(active.conversation.send("again")).rejects.toThrow("draining");
  expect(finished).not.toHaveBeenCalled();
  release();
  await drained;
  expect(finished).toHaveBeenCalledOnce();
  const id = active.conversation.transcript().turns[0]!.receipt;
  writeFileSync(file("exists"), "preserve");
  expect(() => store.snapshot(file("exists"))).toThrow();
  expect(readFileSync(file("exists"), "utf8")).toBe("preserve");
  store.snapshot(file("copy"));
  store.close();

  const restored = await sqliteSessionStore(file("copy"));
  try {
    const next = makeNativeRuntime(agent, { scope: () => owner, store: restored, interactions: policy });
    const resume = (id: string) => next.sessions.resumeSession(handle, id);
    owner = { ...scope, tenant: "other" };
    await expect(resume("open")).rejects.toThrow("unavailable");
    owner = scope;
    await expect(resume("ended")).rejects.toThrow("unavailable");
    const resumed = await resume("open");
    expect((await resumed.conversation.send("hello", key)).receipt).toBe(id);
    expect(generate).toHaveBeenCalledOnce();
    const waiting = await resume("wait");
    expect((await waiting.conversation.respond([{
      interactionId: prompt.interactions[0]!.id, optionId: "approve",
    }])).text).toBe("done");
    expect(generate).toHaveBeenCalledTimes(2);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1_000);
    try { await expect(resume("old")).rejects.toThrow("unavailable"); }
    finally { clock.mockRestore(); }
  } finally { restored.close(); }
});
