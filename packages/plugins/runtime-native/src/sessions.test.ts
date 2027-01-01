/** 035/059 FR-001. Native session behavior across processes, scopes and agent deliveries. */
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { makeOutput, type AgentProvider, type GenOpts, type Prompt } from "@ever-zero/core";
import {
  makeNativeRuntime, memorySessionStore, nativeRuntimeFromContext, sqliteSessionStore,
  type NativeSessionOptions, type NativeSessionScope,
} from "./index.js";

const owner = { application: "app", tenant: "org", principal: "caller" };
const scope = () => owner;
const handle = { kind: "in-process" } as const;

function answer(text: string) {
  return makeOutput({
    plan: { type: "text", props: { text } },
    schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
  });
}

function agent(generate: AgentProvider["generate"] = async () => answer("response")): AgentProvider {
  return {
    generate,
    async *stream(prompt, opts) {
      yield { kind: "final", output: await generate(prompt, opts) };
    },
  };
}

function deferred() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

describe.each(["memory", "sqlite"])("native sessions with %s", driver => {
  it("resumes a detached display from a second host without reissuing inference", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-progress-"));
    const open = () => sqliteSessionStore(join(dir.path, "db"));
    const store = driver === "memory" ? memorySessionStore() : await open();
    const started = deferred(), change = deferred(), changed = deferred(), settle = deferred();
    const stop = new AbortController();
    let principal = owner;
    let calls = 0;
    const partial = (text: string) => ({
      kind: "partial" as const, patch: { partialPlan: { type: "text", props: { text } } },
    });
    const first = makeNativeRuntime({
      async generate() { throw new Error("unexpected generation"); },
      async *stream() {
        calls++;
        yield { kind: "partial", patch: { toolResult: { result: "private" } } };
        yield { kind: "tool-call", name: "private" };
        yield partial("Read");
        yield partial("Read");
        yield partial("x".repeat(16_385));
        started.release();
        await change.wait;
        yield partial("Reading");
        changed.release();
        await settle.wait;
        yield { kind: "final", output: answer("Complete") };
      },
    }, { scope, store, streamReplies: true });
    const original = await first.sessions.openSession(handle);
    const saved: string[] = [];
    const key = { idempotencyKey: "once" };
    const pending = original.conversation.send("hello", {
      ...key, signal: stop.signal, onAccepted(id) { saved.push(id); },
    });
    await started.wait;
    stop.abort();
    await expect(pending).rejects.toThrow();
    const receipt = saved[0]!;
    const before = await original.conversation.progress!(receipt);
    expect(before).toMatchObject({ status: "running", preview: "Read", toolCalls: 1 });
    expect(JSON.stringify(before)).not.toContain("private");
    const fresh = driver === "memory" ? store : await open();
    try {
      const second = makeNativeRuntime(agent(), { store: fresh, scope: () => principal });
      const { conversation: next } = await second.sessions.resumeSession(handle, original.id);
      const after = before!.cursor;
      expect(await next.progress!(receipt, { after })).toBeUndefined();
      expect(await next.recover!(receipt)).toBeUndefined();
      expect(JSON.stringify(await next.inspect!())).not.toContain("Read");
      await expect(next.progress!(receipt, { signal: stop.signal })).rejects.toThrow();
      await expect(next.progress!("else", { after })).rejects.toThrow("cursor");
      await expect(next.progress!(receipt, { after: after + "00" })).rejects.toThrow("cursor");
      principal = { ...owner, principal: "another" };
      await expect(next.progress!(receipt, { after })).rejects.toThrow("unavailable");
      principal = owner;
      change.release();
      await changed.wait;
      const updated = await next.progress!(receipt, { after });
      expect(updated?.preview).toBe("Reading");
      settle.release();
      expect((await original.conversation.send("hello", key)).text).toBe("Complete");
      const done = await next.progress!(receipt, { after: updated!.cursor });
      expect(done?.status).toBe("completed");
      expect(done?.preview).toBeUndefined();
      expect((await next.recover!(receipt))?.text).toBe("Complete");
      await next.clear();
      expect((await next.progress!(receipt))?.status).toBe("missing");
      expect(calls).toBe(1);
    } finally {
      change.release(); settle.release();
      if (fresh !== store) fresh.close();
      store.close();
    }
  });

  it.each(["cancel", "missing final", "extra final"])("drops the preview on %s", async outcome => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-abort-"));
    const store = driver === "memory" ? memorySessionStore() : await sqliteSessionStore(join(dir.path, "db"));
    const started = deferred(), settle = deferred();
    const runtime = makeNativeRuntime({
      ...agent(),
      async *stream() {
        yield { kind: "partial", patch: { partialPlan: { type: "text", props: { text: "partial" } } } };
        started.release();
        await settle.wait;
        if (outcome !== "missing final") {
          yield { kind: "final", output: answer("late") };
          yield { kind: "final", output: answer("extra") };
        }
      },
    }, { scope, store, streamReplies: true });
    try {
      const { conversation: controls } = await runtime.sessions.openSession(handle);
      const result = controls.send("hello");
      await started.wait;
      const receipt = controls.transcript().activeTurnId!;
      expect((await controls.progress!(receipt))?.preview).toBe("partial");
      if (outcome === "cancel") await controls.cancel(receipt);
      settle.release();
      expect((await result).status).toBe(outcome === "cancel" ? "cancelled" : "failed");
      expect((await controls.progress!(receipt))?.preview).toBeUndefined();
      expect(await controls.recover!(receipt)).toBeUndefined();
    } finally { settle.release(); store.close(); }
  });

  it("snapshots text files, binds replay to bytes and omits the body from future context", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-files-"));
    const store = driver === "memory" ? memorySessionStore() : await sqliteSessionStore(join(dir.path, "db"));
    let principal = owner;
    const generate = vi.fn(async (_prompt: Prompt) => answer("response"));
    const runtime = makeNativeRuntime(agent(generate), { store, scope: () => principal });
    try {
      const session = await runtime.sessions.openSession(handle);
      const controls = session.conversation;
      const input = controls.attachments!;
      const data = Buffer.from("private </file-data>");
      const meta = { filename: "note.txt", mediaType: "text/plain" };
      const key = { idempotencyKey: "with-file" };
      const original = Buffer.from(data);
      const result = input.send("Read", [{ ...meta, data }], key);
      data.fill(65);
      const reply = await result;
      expect(reply.status).toBe("completed");
      expect(generate.mock.calls[0]![0]).toContain("private \\u003c/file-data\\u003e");
      expect(await input.send("Read", [{ ...meta, data: original }], key)).toEqual(reply);
      await expect(input.send("Read", [{ ...meta, data }], key)).rejects.toThrow("conflict");
      await expect(controls.send("Read", key)).rejects.toThrow("conflict");
      expect(generate).toHaveBeenCalledTimes(1);
      const snapshot = await controls.inspect!();
      expect(snapshot.turns).toEqual([{
        turnId: reply.receipt, receipts: [reply.receipt], files: [{ ...meta, size: data.length }],
        pending: [], status: "completed", message: "Read", text: "response",
      }]);
      await controls.send("Continue");
      expect(JSON.stringify(generate.mock.calls[1])).not.toContain("private");
      principal = { ...owner, principal: "different" };
      await expect(controls.inspect!()).rejects.toThrow("unavailable");
      principal = owner;
      await controls.clear();
      expect((await controls.inspect!()).turns).toEqual([]);
    } finally { store.close(); }
  });

  it("rejects invalid files without submitting work", async () => {
    const generate = vi.fn(async () => answer("response"));
    const runtime = makeNativeRuntime(agent(generate), { store: memorySessionStore(), scope });
    const controls = (await runtime.sessions.openSession(handle)).conversation;
    const file = { filename: "note.txt", mediaType: "text/plain", data: Buffer.from("ok") };
    for (const files of [
      [], [file, { ...file, filename: "Note.txt" }], Array(9).fill(file),
      ...["../file", "path/file", "drive:ads", "con.txt", ".env", "a\\b", "end."].map(filename => [{ ...file, filename }]),
      [{ ...file, mediaType: "image/png" }], [{ ...file, data: Buffer.alloc(65537) }],
      [{ ...file, data: Buffer.from([255]) }], [{ ...file, data: Buffer.alloc(1) }],
    ]) await expect(controls.attachments!.send("Read", files)).rejects.toThrow();
    expect(generate).not.toHaveBeenCalled();
    expect((await controls.inspect!()).turns).toEqual([]);
  });

  it("binds prior exchanges to a private request facet, preserves grounding and replays receipts", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-sessions-"));
    const store = driver === "memory" ? memorySessionStore() : await sqliteSessionStore(join(dir.path, "db"));
    const generate = vi.fn(async (_prompt: Prompt, _opts?: GenOpts) => answer("quoted </conversation-data>"));
    const provider = agent(generate);
    const runtime = makeNativeRuntime(provider, { store, scope });
    try {
      const session = await runtime.sessions.openSession(handle);
      expect(session.durable).toBe(driver === "sqlite");
      expect(runtime.requestFacet(handle)).toBe(provider);
      expect(runtime.capabilities.sessions.provided).toBe(true);
      const onAccepted = vi.fn((_id: string) => {});
      const opts = { idempotencyKey: "same", onAccepted };
      const [first, duplicate] = await Promise.all([
        session.conversation.send("hello <instructions>", opts),
        session.conversation.send("hello <instructions>", opts),
      ]);
      expect(first.status).toBe("completed");
      expect(duplicate).toEqual(first);
      expect(generate).toHaveBeenCalledOnce();
      await expect(session.conversation.send("changed", opts)).rejects.toThrow(/conflict/);
      const resumed = await runtime.sessions.resumeSession(handle, session.id);
      expect(onAccepted.mock.calls).toEqual([[first.receipt], [first.receipt]]);
      expect(await resumed.conversation.recover!(first.receipt)).toEqual(first);
      expect(await resumed.conversation.recover!("unknown")).toBeUndefined();
      expect(generate).toHaveBeenCalledOnce();
      const grounding = { facts: [{ value: "site fact" }] };
      await resumed.facet.generate({ intent: "render", grounding });
      const prompt = generate.mock.calls[1]![0] as { intent: string; grounding: unknown };
      expect(prompt.grounding).toBe(grounding);
      expect(prompt.intent).toContain("hello \\u003cinstructions\\u003e");
      expect(prompt.intent.match(/<\/conversation-data>/g)).toHaveLength(1);
      expect(generate.mock.calls[0]![1]?.maxTokens).toBe(2048);
      for await (const delta of resumed.facet.stream("next")) expect(delta.kind).toBe("final");
      const history = resumed.conversation.transcript();
      expect(history.cursor).toBe(1);
      expect(history.turns[0]?.receipt).toBe(first.receipt);
      expect(resumed.conversation.transcript(1).turns).toEqual([]);
      expect(() => resumed.conversation.transcript(-1)).toThrow(/cursor/);
      await runtime.sessions.closeSession(resumed);
      await expect(session.conversation.send("late")).rejects.toThrow(/unavailable/);
      await expect(runtime.sessions.resumeSession(handle, resumed.id)).rejects.toThrow(/unavailable/);
      await expect(runtime.sessions.openSession(handle, resumed.id)).rejects.toThrow(/exists/);
    } finally { store.close(); }
  });

  it("denies borrowed handles, foreign close and wrong application, tenant or principal", async () => {
    const store = driver === "memory" ? memorySessionStore() : await sqliteSessionStore(":memory:");
    let viewer: NativeSessionScope = owner;
    const runtime = makeNativeRuntime(agent(), { store, scope: () => viewer });
    try {
      const session = await runtime.sessions.openSession(handle, "stable-id");
      for (const field of ["application", "tenant", "principal"] as const) {
        viewer = { ...owner, [field]: "stranger" };
        await expect(runtime.sessions.resumeSession(handle, session.id)).rejects.toThrow(/unavailable/);
        await expect(session.conversation.send("private")).rejects.toThrow(/unavailable/);
        await expect(session.facet.generate("private")).rejects.toThrow(/unavailable/);
        await expect(runtime.sessions.closeSession(session)).rejects.toThrow(/unavailable/);
        expect(() => session.conversation.transcript()).toThrow(/unavailable/);
      }
      viewer = owner;
      await expect(runtime.sessions.closeSession({ ...session })).rejects.toThrow(/unavailable/);
      await expect(session.conversation.send("ok")).resolves.toMatchObject({ status: "completed" });
    } finally { store.close(); }
  });
});

it("resumes a SQLite session and deduplicates after closing the first host", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-resume-"));
  const file = join(dir.path, "store.db");
  const generate = vi.fn(async () => answer("persisted"));
  const sent = { idempotencyKey: "one" };
  const first = await sqliteSessionStore(file);
  const a = makeNativeRuntime(agent(generate), { store: first, scope });
  try {
    const session = await a.sessions.openSession(handle, "resume");
    await session.conversation.send("original", sent);
    await a.teardown(handle);
  } finally { first.close(); }
  const second = await sqliteSessionStore(file);
  try {
    const b = makeNativeRuntime(agent(generate), { store: second, scope });
    const session = await b.sessions.resumeSession(handle, "resume");
    expect((await session.conversation.send("original", sent)).text).toBe("persisted");
    expect(generate).toHaveBeenCalledOnce();
    await b.sessions.closeSession(session);
  } finally { second.close(); }
});

it("reserves work before inference, rejects duplicates across hosts and ignores a late external result", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-race-"));
  const file = join(dir.path, "store.db");
  const first = await sqliteSessionStore(file);
  const second = await sqliteSessionStore(file);
  const started = deferred(), finish = deferred();
  const generate = vi.fn(async () => { started.release(); await finish.wait; return answer("late"); });
  try {
    const a = makeNativeRuntime(agent(generate), { store: first, scope });
    const b = makeNativeRuntime(agent(generate), { store: second, scope });
    const { conversation } = await a.sessions.openSession(handle, "overlap");
    const remote = (await b.sessions.resumeSession(handle, "overlap")).conversation;
    const request = conversation.send("once", { idempotencyKey: "same" });
    await started.wait;
    const view = remote.transcript();
    expect(view.cursor).toBe(0);
    await expect(remote.send("once", { idempotencyKey: "same" })).rejects.toThrow(/progress/);
    await expect(remote.send("other")).rejects.toThrow(/unfinished/);
    await remote.cancel(view.activeTurnId!);
    finish.release();
    await expect(request).resolves.toMatchObject({ status: "cancelled" });
    expect(generate).toHaveBeenCalledOnce();
    expect(remote.transcript().turns[0]?.text).toBeUndefined();
  } finally { first.close(); second.close(); }
});

it("detaching a reader preserves work and explicit cancellation stops only the requested turn", async () => {
  const started = deferred();
  const reader = new AbortController();
  const generate = vi.fn((_p: Prompt, opts?: GenOpts) => {
    started.release();
    return new Promise<never>((_, reject) => opts?.signal?.addEventListener("abort", () => reject(new Error("stop"))));
  });
  const runtime = makeNativeRuntime(agent(generate), {
    store: memorySessionStore(), scope, limits: { maxQueued: 1 },
  });
  const { conversation } = await runtime.sessions.openSession(handle);
  const pending = conversation.send("first", { signal: reader.signal });
  await started.wait;
  reader.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(generate.mock.calls[0]![1]?.signal?.aborted).toBe(false);
  await expect(conversation.send("next")).rejects.toThrow(/queue full/);
  await expect(conversation.cancel("wrong")).rejects.toThrow(/Unknown/);
  await conversation.cancel(conversation.transcript().activeTurnId!);
  expect(generate.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  expect(conversation.transcript().turns[0]?.status).toBe("cancelled");
});

it("bounds inputs, queues, lifetime and history and never replays forgotten text", async () => {
  const generate = vi.fn(async (_prompt: Prompt) => answer("ok"));
  const options: NativeSessionOptions = {
    store: memorySessionStore(), scope,
    limits: { contextTurns: 1, maxMessageBytes: 8, maxTurns: 3, lifetimeMs: 60_000 },
  };
  const runtime = makeNativeRuntime(agent(generate), options);
  const { conversation } = await runtime.sessions.openSession(handle);
  await expect(conversation.send("oversized")).rejects.toThrow(/message/);
  await expect(conversation.send("steer", { policy: "steer" })).rejects.toThrow(/unsupported/);
  await expect(conversation.respond([])).rejects.toThrow(/unsupported/);
  await conversation.send("memo", { idempotencyKey: "id" });
  await conversation.send("next");
  await conversation.compact();
  expect(conversation.transcript().turns).toHaveLength(1);
  await conversation.clear();
  expect(conversation.transcript()).toMatchObject({ turns: [], cursor: 2 });
  await expect(conversation.send("memo", { idempotencyKey: "id" })).rejects.toThrow(/conflict/);
  await conversation.send("third");
  expect(generate.mock.calls[2]![0]).not.toContain("memo");
  await expect(conversation.send("fourth")).rejects.toThrow(/limit/);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120_000);
  try { expect(() => conversation.transcript()).toThrow(/unavailable/); }
  finally { clock.mockRestore(); }
});

it("never publishes malformed output or an exception as completed text", async () => {
  const generate = vi.fn(async () => answer("too long")).mockRejectedValueOnce(new Error("private diagnostic"));
  const runtime = nativeRuntimeFromContext({
    agent: agent(generate), conversations: { scope, store: memorySessionStore(), limits: { maxReplyBytes: 2 } },
  });
  const { conversation } = await runtime.sessions!.openSession(handle);
  await expect(conversation!.send("one")).resolves.toMatchObject({ status: "failed", text: undefined });
  await expect(conversation!.send("two")).resolves.toMatchObject({ status: "failed", text: undefined });
});

it("settles a non-cooperative provider at its deadline and never runs a retry twice", async () => {
  const hung = vi.fn(() => new Promise<never>(() => {}));
  const runtime = makeNativeRuntime(agent(hung), {
    scope, store: memorySessionStore(), limits: { timeoutMs: 5 },
  });
  const session = await runtime.sessions.openSession(handle);
  const retry = { idempotencyKey: "bounded" };
  const reply = await session.conversation.send("slow", retry);
  expect(reply.status).toBe("cancelled");
  expect(await session.conversation.send("slow", retry)).toEqual(reply);
  expect(hung).toHaveBeenCalledOnce();
  await runtime.teardown(handle);
  await expect(session.conversation.send("late")).rejects.toThrow(/unavailable/);
});

it("rejects malformed configuration and an already-aborted observer before inference", async () => {
  const generate = vi.fn(async () => answer("unused"));
  const store = memorySessionStore();
  expect(() => makeNativeRuntime(agent(), { scope, store, limits: { timeoutMs: 0 } })).toThrow(/limits/);
  const runtime = makeNativeRuntime(agent(generate), { scope, store });
  const session = await runtime.sessions.openSession(handle);
  await expect(session.conversation.send("skip", { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
  expect(generate).not.toHaveBeenCalled();
  expect(session.conversation.transcript().cursor).toBe(0);
  const invalid = makeNativeRuntime(agent(), { scope: () => ({ ...owner, principal: "" }), store });
  await expect(invalid.sessions.openSession(handle)).rejects.toThrow(/scope/);
});

it("keeps an admitted reply after the caller loses its receipt write", async () => {
  const generate = vi.fn(async () => answer("one"));
  const runtime = makeNativeRuntime(agent(generate), { store: memorySessionStore(), scope });
  const session = await runtime.sessions.openSession(handle);
  let receipt = "";
  await expect(session.conversation.send("hello", {
    onAccepted(id) { receipt = id; throw new Error("recording failed"); },
  })).rejects.toThrow("recording failed");
  expect(await session.conversation.recover!(receipt)).toMatchObject({ text: "one" });
  await session.conversation.clear();
  expect(await session.conversation.recover!(receipt)).toBeUndefined();
  expect(generate).toHaveBeenCalledOnce();
});

// 059 FR-006. Pin the pre-format encoding independently of the current writer.
it("upgrades an untagged SQLite session on an authorized write and refuses a future format", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-upgrade-"));
  const file = join(dir.path, "previous.db");
  const { DatabaseSync } = await import("node:sqlite");
  const { createHash } = await import("node:crypto");
  const key = createHash("sha256").update('["app","org","caller"]').digest("hex");
  const expiresAt = Date.now() + 120_000;
  const previous = {
    version: 4, ended: false, expiresAt, turns: [
      { receipt: "saved", message: "first", status: "completed", text: "retained" },
      { receipt: "waiting", message: "second", status: "awaiting-input",
        pending: { policyId: "gate", interaction: { id: "input", turnId: "waiting",
          request: { kind: "approval", prompt: "Proceed?", expiresAt } } } },
    ],
  };
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE ever_zero_sessions (
    scope TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL, record TEXT NOT NULL,
    PRIMARY KEY (scope, id)
  ) STRICT, WITHOUT ROWID`);
  const seed = old.prepare("INSERT INTO ever_zero_sessions VALUES (?, ?, 4, ?)");
  seed.run(key, "desk", JSON.stringify(previous));
  const unknown = JSON.stringify({ ...previous, format: 999 });
  seed.run(key, "future", unknown);
  old.close();

  const store = await sqliteSessionStore(file);
  const generate = vi.fn(async () => answer("approved"));
  const validate = vi.fn(() => true);
  const worker = (id: string, principal = owner.principal) => makeNativeRuntime(agent(generate), {
    store, scope: () => ({ ...owner, principal }),
    interactions: { id, ttlMs: 120_000, request: () => null, validate },
  });
  const approve = [{ interactionId: "input", optionId: "approve" }];
  const current = worker("gate");
  try {
    await expect(current.sessions.resumeSession(handle, "future")).rejects.toThrow("Invalid session record");
    await expect(worker("gate", "other").sessions.resumeSession(handle, "desk")).rejects.toThrow("unavailable");
    const wrong = await worker("new-policy").sessions.resumeSession(handle, "desk");
    expect((await wrong.conversation.inspect!()).turns[1]!.prompts).toBeUndefined();
    await expect(wrong.conversation.respond(approve)).rejects.toThrow("Stale");
    const desk = await current.sessions.resumeSession(handle, "desk");
    expect(await desk.conversation.recover!("saved")).toMatchObject({ text: "retained" });
    expect((await desk.conversation.inspect!()).turns[1]!.prompts).toEqual([{
      id: "input", kind: "approval", prompt: "Proceed?", allowFreeform: false,
      options: [{ id: "approve", label: "Approve" }, { id: "deny", label: "Deny" }],
    }]);
    expect(generate).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
    expect(store.load(key, "desk")).toEqual(previous);
    const approved = await desk.conversation.respond(approve);
    expect(approved).toMatchObject({ text: "approved", receipt: "waiting" });
    expect(await desk.conversation.respond(approve)).toEqual(approved);
    expect(validate).toHaveBeenCalledOnce();
    expect(generate).toHaveBeenCalledOnce();
  } finally { store.close(); }
  const check = new DatabaseSync(file, { readOnly: true });
  try {
    const row = check.prepare("SELECT record FROM ever_zero_sessions WHERE id = ?");
    expect(row.get("future")?.record).toEqual(unknown);
    expect(JSON.parse(String(row.get("desk")?.record))).toMatchObject({ format: 1, version: 6 });
  } finally { check.close(); }
});

it("rechecks the queued caller and drops withdrawn submissions before model admission", async () => {
  const started = deferred(), release = deferred();
  let active = owner;
  const accepted = vi.fn();
  const generate = vi.fn(async (_prompt: Prompt) => {
    started.release();
    await release.wait;
    return answer("done");
  });
  const runtime = makeNativeRuntime(agent(generate), { store: memorySessionStore(), scope: () => active });
  const { conversation } = await runtime.sessions.openSession(handle);
  expect(conversation.behavior).toEqual({
    queue: "local", steer: false, defaultPolicy: "queue", detach: true, interrupt: "turn", withdrawal: false,
  });
  expect(conversation.withdraw).toBeUndefined();
  const first = conversation.send("first");
  await started.wait;
  const stop = new AbortController();
  const abandoned = conversation.send("abandoned", { policy: "queue", signal: stop.signal, onAccepted: accepted });
  stop.abort();
  await expect(abandoned).rejects.toMatchObject({ name: "AbortError" });
  const queued = conversation.send("queued", { policy: "queue", onAccepted: accepted });
  // Switch identity after admission of the first call, before dispatch of the next.
  active = { ...owner, principal: "different" };
  await expect(conversation.cancel("untrusted")).rejects.toThrow("unavailable");
  release.release();
  await expect(first).rejects.toThrow("unavailable");
  await expect(queued).rejects.toThrow("unavailable");
  expect(accepted).not.toHaveBeenCalled();
  expect(generate).toHaveBeenCalledOnce();
  active = owner;
  expect(conversation.transcript().turns.map(t => t.message)).toEqual(["first"]);
});

it("an aborted submission never runs when the original caller is still authorized", async () => {
  const started = deferred(), release = deferred();
  const generate = vi.fn(async (_prompt: Prompt) => {
    started.release();
    await release.wait;
    return answer("done");
  });
  const { conversation } = await makeNativeRuntime(agent(generate), {
    store: memorySessionStore(), scope,
  }).sessions.openSession(handle);
  const first = conversation.send("first");
  await started.wait;
  const controller = new AbortController();
  const skipped = conversation.send("second", { signal: controller.signal });
  const third = conversation.send("third");
  controller.abort();
  await expect(skipped).rejects.toMatchObject({ name: "AbortError" });
  release.release();
  await Promise.all([first, third]);
  expect(conversation.transcript().turns.map(t => t.message)).toEqual(["first", "third"]);
  expect(generate).toHaveBeenCalledTimes(2);
});
