/** 059 FR-009..011. Both native hosts read the same sequence of revisions. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { conversationView, makeOutput, type ConversationSnapshot } from "@ever-zero/core";
import { makeNativeRuntime, memorySessionStore } from "./index.js";

const example: { message: string; answer: string; preview: string; prompt: string;
  steps: [string, string, number, number][] } = JSON.parse(readFileSync(
    new URL("../../../../docs/specs/059-agent-operations/views-v1.json", import.meta.url), "utf8"));

it("selects running, settled, failed, waiting, cancelled and cleared deliveries from immutable snapshots", async () => {
  const store = memorySessionStore();
  const scope = () => ({ application: "desk", tenant: "org", principal: "reader" });
  const reader = makeNativeRuntime({ async generate() { throw new Error("failed"); }, async *stream() {} }, { scope, store });
  let started!: () => void;
  let finish!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const resume = new Promise<void>(resolve => { finish = resolve; });
  const runtime = makeNativeRuntime({
    async generate() { throw new Error("unexpected send"); },
    async *stream() {
      yield { kind: "partial", patch: { partialPlan: { type: "text", props: { text: example.preview } } } };
      started();
      await resume;
      yield { kind: "final", output: makeOutput({
        plan: { type: "text", props: { text: example.answer } },
        schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
      }) };
    },
  }, { scope, store, streamReplies: true });
  const gate = makeNativeRuntime({ async generate() { throw new Error("unexpected send"); }, async *stream() {} }, {
    scope, store, interactions: {
      id: "review", ttlMs: 60_000, request: () => ({ kind: "question", prompt: example.prompt }), validate: () => true,
    },
  });
  const handle = { kind: "in-process" } as const;
  const { conversation, id } = await runtime.sessions.openSession(handle);
  const check = (view: ReturnType<typeof conversationView>, index: number) => {
    const [label, phase, size, failures] = example.steps[index]!;
    expect(view.phase, label).toBe(phase);
    expect(view.turns, label).toHaveLength(size);
    expect(view.failures, label).toHaveLength(failures);
    expect(view.latestAnswer?.text, label).toBe(index >= 2 && index < 6 ? example.answer : undefined);
    expect(view.nextPrompt?.prompt, label).toBe(index === 4 ? example.prompt : undefined);
  };
  const empty = conversationView(await conversation.inspect!());
  check(empty, 0);
  let receipt = "";
  const sending = conversation.send(example.message, { idempotencyKey: "a", onAccepted(id) { receipt = id; } });
  await ready;
  const selected = () => conversation.inspect!(undefined, { observe: receipt }).then(conversationView);
  const active = await selected();
  finish();
  check(active, 1);
  expect(active.byReceipt(receipt)?.text).toBeUndefined();
  expect(active.observation).toEqual({ receipt, status: "running", preview: example.preview, toolCalls: 0 });
  expect((await sending).receipt).toBe(receipt);
  const answered = await selected();
  check(answered, 2);
  expect(answered.observation).toEqual({ receipt, status: "completed", text: example.answer });
  const other = (await reader.sessions.resumeSession(handle, id)).conversation;
  await other.send("fail", { idempotencyKey: "b" });
  check(await selected(), 3);
  const gated = (await gate.sessions.resumeSession(handle, id)).conversation;
  await gated.send("wait", { idempotencyKey: "c" });
  const waiting = conversationView(await gated.inspect!());
  check(waiting, 4);
  expect((await selected()).nextPrompt).toBeUndefined();
  expect(Object.isFrozen(waiting.nextPrompt!.options)).toBe(true);
  await gated.withdraw!(waiting.nextPrompt!.id);
  check(await selected(), 5);
  await gated.clear();
  const cleared = await selected();
  check(cleared, 6);
  expect(cleared.observation).toEqual({ receipt, status: "missing" });
  check(empty, 0);
  check(answered, 2);
  check(waiting, 4);
  expect(active.observation?.status).toBe("running");
});

it("distinguishes server admission chains, edits and unrelated batches", () => {
  const receipts = ["first", "second"];
  const turn = { turnId: "t", receipts, status: "running", pending: [], files: [], text: "private" } as const;
  const snapshot: ConversationSnapshot = { ended: false, turns: [turn] };
  const grouped = conversationView(snapshot);
  expect(grouped.forOperation(["first"])).toBeUndefined();
  expect(grouped.forOperation(["first", "second"])).toBe(grouped.turns[0]);
  expect(grouped.forOperation(["first", "second", "second"])).toBeUndefined();
  const edits = { ...turn, corrections: { original: "first", edits: ["second"], available: true } };
  const revised = conversationView({ ...snapshot, turns: [edits] });
  expect(revised.forOperation(["second"])).toBeUndefined();
  expect(revised.forOperation(["first"])).toBe(revised.turns[0]);
  expect(revised.turns[0]?.text).toBeUndefined();
  const duplicate = conversationView({ ...snapshot, turns: [turn, { ...turn, turnId: "t2", receipts: ["second"] }] });
  expect(duplicate.byReceipt("second")).toBeUndefined();
  expect(duplicate.forOperation(["second", "first"])).toBeUndefined();
  const ended = conversationView({ ...snapshot, ended: true });
  expect(ended.phase).toBe("ended");
  expect(ended.forOperation(receipts)).toBeUndefined();
  receipts.length = 0;
  expect(grouped.turns[0]?.receipts).toEqual(["first", "second"]);
  expect(Object.isFrozen(revised.turns[0]?.corrections?.edits)).toBe(true);
});
