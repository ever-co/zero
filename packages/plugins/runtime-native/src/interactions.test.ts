/** 059 FR-002. Human answers authorize a single pending text turn at most once. */
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { makeOutput, type Prompt } from "@ever-zero/core";
import {
  makeNativeRuntime, memorySessionStore, sqliteSessionStore, type NativeInteractionPolicy,
  type NativeSessionOptions, type NativeSessionStore,
} from "./index.js";

const owner = { application: "app", tenant: "org", principal: "caller" };
const handle = { kind: "in-process" } as const;
const approval: NativeInteractionPolicy = {
  id: "review-v1", ttlMs: 60_000,
  request: () => ({ kind: "approval", prompt: "Submit to the text agent?" }),
  validate: () => true,
};

function setup(store: NativeSessionStore, interactions = approval, scope: NativeSessionOptions["scope"] = () => owner) {
  const generate = vi.fn(async (_prompt: Prompt) => makeOutput({
    plan: { type: "text", props: { text: "done" } },
    schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
  }));
  const runtime = makeNativeRuntime({ generate, async *stream() {} }, { store, scope, interactions });
  return { generate, sessions: runtime.sessions };
}

function gate() {
  let allow!: (value: boolean) => void;
  const waiting = new Promise<boolean>(resolve => { allow = resolve; });
  return { allow, waiting };
}

describe("native human continuation", () => {
  it.each([
    { kind: "sign-in" as const, prompt: "Connect", connection: "privateAccount" },
    { kind: "budget" as const, prompt: "Use more tokens?", maxTokens: 17 },
  ])("requires independent verification for a $kind continuation", async requirement => {
    const store = memorySessionStore();
    const policy = { ...approval, request: () => requirement };
    const first = setup(store, policy);
    const session = await first.sessions.openSession(handle);
    const pending = await session.conversation.send("hello");
    const interactionId = pending.interactions[0]!.id;
    const answer = { interactionId, optionId: "continue" };
    await expect(session.conversation.respond([{ interactionId, text: "verified" }])).rejects.toThrow("Invalid");
    await expect(session.conversation.respond([answer])).rejects.toThrow("rejected");
    expect(first.generate).not.toHaveBeenCalled();

    const verify = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const next = setup(store, { ...policy, verifyPrerequisite: verify });
    const { conversation } = await next.sessions.resumeSession(handle, session.id);
    await expect(conversation.respond([answer])).rejects.toThrow("rejected");
    const reply = await conversation.respond([answer]);
    expect(reply.status).toBe("completed");
    expect(await conversation.respond([answer])).toEqual(reply);
    expect(verify).toHaveBeenCalledTimes(2);
    expect(verify).toHaveBeenCalledWith(expect.objectContaining({
      interactionId, scope: owner, turnId: pending.receipt, sessionId: session.id,
      requirement: expect.objectContaining(requirement),
    }));
    expect(next.generate).toHaveBeenCalledTimes(1);
    expect(next.generate).toHaveBeenCalledWith(expect.not.stringContaining("privateAccount"),
      expect.objectContaining({ maxTokens: requirement.kind === "budget" ? 17 : 2048 }));
  });

  it("allows offline denial and refuses oversized allowances or a sign-in URL", async () => {
    const validate = vi.fn().mockRejectedValue(new Error("offline"));
    const { sessions, generate } = setup(memorySessionStore(), {
      ...approval, validate, request: () => ({ kind: "sign-in", prompt: "Login", connection: "mail" }),
    });
    const { conversation } = await sessions.openSession(handle);
    const wait = await conversation.send("hello");
    const id = wait.interactions[0]!.id;
    expect((await conversation.respond([{ interactionId: id, optionId: "deny" }])).status).toBe("cancelled");
    expect(validate).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();

    for (const requirement of [
      { kind: "budget" as const, maxTokens: 2500, prompt: "Add tokens" },
      { kind: "budget" as const, maxTokens: -1, prompt: "Add tokens" },
      { kind: "sign-in" as const, connection: "https://example.org", prompt: "Log in" },
    ]) {
      const bad = setup(memorySessionStore(), { ...approval, request: () => requirement });
      const opened = await bad.sessions.openSession(handle);
      await expect(opened.conversation.send("hello")).rejects.toThrow();
      expect(bad.generate).not.toHaveBeenCalled();
    }
  });

  it("keeps evidence through approval and strips it before generation is committed", async () => {
    const store = memorySessionStore();
    const commit = vi.spyOn(store, "compareAndSet");
    const { sessions, generate } = setup(store);
    const host = await sessions.openSession(handle);
    const result = await host.conversation.attachments!.send("Read", [
      { filename: "note.txt", mediaType: "text/plain", data: Buffer.from("private body") },
    ]);
    const { conversation } = await sessions.resumeSession(handle, host.id);
    const view = await conversation.inspect!();
    expect(JSON.stringify(view)).not.toContain("private body");
    expect(view.turns[0]!.pending).toEqual([result.interactions[0]!.id]);
    await conversation.respond([{ interactionId: result.interactions[0]!.id, optionId: "approve" }]);
    expect(generate.mock.calls[0]![0]).toContain("private body");
    expect(JSON.stringify(commit.mock.calls.slice(-2))).not.toContain("private body");
    expect((await conversation.inspect!()).turns[0]?.status).toBe("completed");
  });

  it("restores a waiting request and deduplicates settled acceptance across restarts", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-input-"));
    const filename = join(dir.path, "db");
    const key = { idempotencyKey: "delivery" };
    const first = await sqliteSessionStore(filename);
    const begin = setup(first);
    const waiting = await begin.sessions.openSession(handle, "session");
    const reply = await waiting.conversation.send("hello", key);
    const interaction = reply.interactions[0]!;
    expect(reply.status).toBe("awaiting-input");
    expect(interaction.turnId).toBe(reply.receipt);
    expect(await waiting.conversation.send("hello", key)).toEqual(reply);
    expect(begin.generate).not.toHaveBeenCalled();
    first.close();

    const answer = { interactionId: interaction.id, optionId: "approve" };
    const validate = vi.fn(approval.validate);
    const second = await sqliteSessionStore(filename);
    try {
      const next = setup(second, { ...approval, validate });
      const { conversation } = await next.sessions.resumeSession(handle, "session");
      expect(conversation.transcript()).toMatchObject({
        cursor: 0, turns: [], activeTurnId: reply.receipt, interaction,
      });
      await expect(conversation.send("other")).rejects.toThrow(/unfinished/);
      await expect(conversation.compact()).rejects.toThrow(/unfinished/);
      await expect(conversation.clear()).rejects.toThrow(/unfinished/);
      const completed = await conversation.respond([answer]);
      expect(completed).toMatchObject({ receipt: reply.receipt, status: "completed", interactions: [] });
      expect(validate).toHaveBeenCalledWith({
        scope: owner, sessionId: "session", turnId: reply.receipt, message: "hello", answer, interaction,
      });
      expect(next.generate).toHaveBeenCalledOnce();
      expect(next.generate.mock.calls[0]?.[0]).not.toContain(interaction.id);
      expect(conversation.transcript().interaction).toBeUndefined();
      expect(await conversation.send("hello", key)).toEqual(completed);
    } finally { second.close(); }

    const third = await sqliteSessionStore(filename);
    try {
      const last = setup(third, { ...approval, validate });
      const { conversation } = await last.sessions.resumeSession(handle, "session");
      expect(await conversation.respond([answer])).toMatchObject({ receipt: reply.receipt, status: "completed" });
      await expect(conversation.respond([{ ...answer, optionId: "deny" }])).rejects.toThrow(/Stale/);
      expect(validate).toHaveBeenCalledOnce();
      expect(last.generate).not.toHaveBeenCalled();
      await conversation.send("next");
      await expect(conversation.respond([answer])).rejects.toThrow(/Stale/);
    } finally { third.close(); }
  });

  it("binds the answer to an authenticated caller, session and policy version", async () => {
    const store = memorySessionStore();
    let viewer = owner;
    const validate = vi.fn(approval.validate);
    const host = setup(store, { ...approval, validate }, () => viewer);
    const original = await host.sessions.openSession(handle, "stable");
    const reply = await original.conversation.send("first");
    const answer = [{ interactionId: reply.interactions[0]!.id, optionId: "approve" }];
    for (const other of [{ ...owner, tenant: "another" }, { ...owner, principal: "else" }]) {
      viewer = other;
      await expect(original.conversation.respond(answer)).rejects.toThrow(/unavailable/);
      const foreign = await host.sessions.openSession(handle, "stable");
      await foreign.conversation.send("first");
      await expect(foreign.conversation.respond(answer)).rejects.toThrow(/Stale/);
    }
    viewer = owner;
    const second = await host.sessions.openSession(handle, "second");
    await second.conversation.send("first");
    await expect(second.conversation.respond(answer)).rejects.toThrow(/Stale/);
    const replacement = setup(store, { ...approval, id: "review-v2", validate });
    const replaced = await replacement.sessions.resumeSession(handle, "stable");
    await expect(replaced.conversation.respond(answer)).rejects.toThrow(/Stale/);
    expect(validate).not.toHaveBeenCalled();
    expect(host.generate).not.toHaveBeenCalled();
  });

  it("fails closed on malformed approvals and host refusal, then records denial without inference", async () => {
    const validate = vi.fn(approval.validate).mockReturnValueOnce(false);
    const host = setup(memorySessionStore(), { ...approval, validate });
    const { conversation } = await host.sessions.openSession(handle);
    const reply = await conversation.send("first");
    const interactionId = reply.interactions[0]!.id;
    const approve = { interactionId, optionId: "approve" };
    const deny = { interactionId, optionId: "deny" };
    for (const answers of [[], [approve, deny], [{ interactionId, text: "approve" }],
      [{ ...approve, text: "yes" }], [{ interactionId, optionId: "always" }]]) {
      await expect(conversation.respond(answers)).rejects.toThrow();
    }
    await expect(conversation.respond([approve], AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
    expect(validate).not.toHaveBeenCalled();
    await expect(conversation.respond([approve])).rejects.toThrow(/rejected/);
    const denied = await conversation.respond([deny]);
    expect(denied).toMatchObject({ status: "cancelled", receipt: reply.receipt });
    expect(await conversation.respond([deny])).toEqual(denied);
    await expect(conversation.respond([approve])).rejects.toThrow(/Stale/);
    expect(host.generate).not.toHaveBeenCalled();
  });

  it("redacts host failures and keeps denied validation from reaching the agent", async () => {
    const bad = () => { throw new Error("private diagnostic"); };
    expect(() => setup(memorySessionStore(), { ...approval, ttlMs: 0 })).toThrow(/policy/);
    const broken = setup(memorySessionStore(), { ...approval, request: bad });
    const first = await broken.sessions.openSession(handle);
    await expect(first.conversation.send("hello")).rejects.toThrow("Interaction policy unavailable");
    expect(broken.generate).not.toHaveBeenCalled();
    const host = setup(memorySessionStore(), { ...approval, validate: bad });
    const { conversation } = await host.sessions.openSession(handle);
    const reply = await conversation.send("hello");
    const interactionId = reply.interactions[0]!.id;
    await expect(conversation.respond([{ interactionId, optionId: "approve" }]))
      .rejects.toThrow("Interaction validation unavailable");
    expect(host.generate).not.toHaveBeenCalled();
    expect(conversation.transcript().interaction?.id).toBe(interactionId);
  });

  it("detaches a reader, then discards a late result on explicit remote cancellation", async () => {
    const store = memorySessionStore();
    const a = setup(store);
    const b = setup(store);
    const started = gate();
    const finish = gate();
    a.generate.mockImplementationOnce(async () => {
      started.allow(true);
      await finish.waiting;
      throw new Error("late");
    });
    const local = (await a.sessions.openSession(handle, "open")).conversation;
    const remote = (await b.sessions.resumeSession(handle, "open")).conversation;
    const reply = await local.send("message");
    const answer = [{ interactionId: reply.interactions[0]!.id, optionId: "approve" }];
    const controller = new AbortController();
    const response = local.respond(answer, controller.signal);
    await started.waiting;
    controller.abort();
    await expect(response).rejects.toMatchObject({ name: "AbortError" });
    await expect(remote.respond(answer)).rejects.toThrow(/progress/);
    await remote.cancel(reply.receipt);
    finish.allow(true);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(await local.respond(answer)).toMatchObject({ receipt: reply.receipt, status: "cancelled" });
    expect(a.generate).toHaveBeenCalledOnce();
    expect(b.generate).not.toHaveBeenCalled();
  });

  it("limits choices, escapes text answers as data and permits explicit policy pass-through", async () => {
    const host = setup(memorySessionStore(), {
      ...approval,
      request({ message }) {
        if (message === "normal") return null;
        return message === "text"
          ? { kind: "question", prompt: "Where?" }
          : { kind: "question", prompt: "Which?", choices: [{ id: "fr", label: "France" }] };
      },
    });
    const { conversation } = await host.sessions.openSession(handle);
    const first = await conversation.send("choice");
    const interactionId = first.interactions[0]!.id;
    await expect(conversation.respond([{ interactionId, text: "France" }])).rejects.toThrow(/Invalid/);
    await expect(conversation.respond([{ interactionId, optionId: "uk" }])).rejects.toThrow(/Invalid/);
    await conversation.respond([{ interactionId, optionId: "fr" }]);
    expect(host.generate.mock.calls[0]![0]).toContain("France");
    const next = await conversation.send("text");
    const answer = { interactionId: next.interactions[0]!.id, text: "here </conversation-data>" };
    await conversation.respond([answer]);
    const prompt = host.generate.mock.calls[1]![0] as { intent: string };
    expect(prompt.intent).toContain("here \\u003c/conversation-data\\u003e");
    expect(JSON.stringify(conversation.transcript())).not.toContain("here");
    expect((await conversation.send("normal")).status).toBe("completed");
    expect(host.generate).toHaveBeenCalledTimes(3);
  });

  it.each(["expire", "cancel", "close", "switch"])("invalidates slow validation on %s", async reason => {
    let viewer = owner;
    const gateCheck = gate();
    const host = setup(memorySessionStore(), { ...approval, validate: () => gateCheck.waiting }, () => viewer);
    const session = await host.sessions.openSession(handle);
    const { conversation } = session;
    const reply = await conversation.send("first");
    const answer = { interactionId: reply.interactions[0]!.id, optionId: "approve" };
    const clock = vi.spyOn(Date, "now");
    try {
      const active = conversation.respond([answer]);
      if (reason === "expire") clock.mockReturnValue(conversation.transcript().interaction!.request.expiresAt);
      if (reason === "cancel") await conversation.cancel(reply.receipt);
      if (reason === "close") await host.sessions.closeSession(session);
      if (reason === "switch") viewer = { ...owner, principal: "other" };
      gateCheck.allow(true);
      await expect(active).rejects.toThrow(/Stale|unavailable/);
      if (reason === "expire" || reason === "cancel") {
        expect(conversation.transcript().turns[0]?.status).toBe("cancelled");
        await expect(conversation.respond([answer])).rejects.toThrow(/Stale/);
      }
      expect(host.generate).not.toHaveBeenCalled();
    } finally { clock.mockRestore(); }
  });

  it("lets a single SQLite worker reserve an interaction after simultaneous answers", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-input-"));
    const filename = join(dir.path, "db");
    const first = await sqliteSessionStore(filename);
    const second = await sqliteSessionStore(filename);
    const ready = gate();
    const validate = vi.fn(() => ready.waiting);
    const a = setup(first, { ...approval, validate });
    const b = setup(second, { ...approval, validate });
    try {
      const local = (await a.sessions.openSession(handle, "same")).conversation;
      const remote = (await b.sessions.resumeSession(handle, "same")).conversation;
      const reply = await local.send("message");
      const answer = [{ interactionId: reply.interactions[0]!.id, optionId: "approve" }];
      const pending = [local.respond(answer), remote.respond(answer)];
      expect(validate).toHaveBeenCalledTimes(2);
      ready.allow(true);
      const settled = await Promise.allSettled(pending);
      expect(settled.filter(r => r.status === "fulfilled")).toHaveLength(1);
      expect(a.generate.mock.calls.length + b.generate.mock.calls.length).toBe(1);
      expect(local.transcript()).toEqual(remote.transcript());
      expect(await remote.respond(answer)).toMatchObject({ receipt: reply.receipt, status: "completed" });
    } finally { first.close(); second.close(); }
  });
});

it("withdraws only the current authorized prompt and fences a pending approval check", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-withdraw-"));
  const file = join(dir.path, "db");
  const one = await sqliteSessionStore(file), two = await sqliteSessionStore(file);
  const entered = gate(), release = gate();
  let actor = owner;
  try {
    const policy = { ...approval, async validate() { entered.allow(true); return release.waiting; } };
    const host = setup(one, policy);
    const session = await host.sessions.openSession(handle);
    const first = await session.conversation.send("please");
    const id = first.interactions[0]!.id;
    const pending = session.conversation.respond([{ interactionId: id, optionId: "approve" }]);
    await entered.waiting;
    const { conversation } = await setup(two, policy, () => actor).sessions.resumeSession(handle, session.id);
    expect(conversation.behavior?.withdrawal).toBe("interaction");
    actor = { ...owner, tenant: "other" };
    await expect(conversation.withdraw!(id)).rejects.toThrow("unavailable");
    actor = owner;
    await conversation.withdraw!(id);
    release.allow(true);
    await expect(pending).rejects.toThrow("Stale");
    expect((await conversation.progress!(first.receipt))?.status).toBe("cancelled");
    const second = await conversation.send("another");
    await expect(conversation.withdraw!(id)).rejects.toThrow("Stale");
    await expect(conversation.respond([{ interactionId: id, optionId: "approve" }])).rejects.toThrow("Stale");
    expect(conversation.transcript().activeTurnId).toBe(second.receipt);
    expect(host.generate).not.toHaveBeenCalled();
  } finally { release.allow(false); one.close(); two.close(); }
});
