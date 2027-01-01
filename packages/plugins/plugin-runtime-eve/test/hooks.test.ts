/** 059 FR-018. The service owns later admission. Only a fixed message may be proposed. */
import { expect, it, vi } from "vitest";
import type { HookContext, HookEvent } from "eve/hooks";
import { followUpHook, sessionDataHook, type FollowUpOptions } from "../src/hooks.js";

const owner = {
  authenticator: "host", principalId: "reader", principalType: "user", issuer: "library",
  subject: "north", attributes: { private: "do not forward" },
};
const session = {
  id: "loan", turn: { id: "t", sequence: 0 }, auth: { current: owner, initiator: owner },
};
const context = {
  session, channel: { kind: "http", metadata: { private: "secret" } },
  turn: { id: "t", status: "settled", input: ["untrusted"] },
};
const event: HookEvent<"turn.settled"> = {
  type: "turn.settled", data: { turnId: "t", outcome: "completed", reply: ["private"] },
};
const options: FollowUpOptions = {
  channel: "http", authenticator: "host", throughTurn: 2, message: "Verify the index",
  authorize: () => true,
};

function fixture(changes: Partial<FollowUpOptions> = {}) {
  const authorize = vi.fn(changes.authorize ?? options.authorize);
  const hook = followUpHook({ ...options, ...changes, authorize });
  const propose = vi.fn(() => ({ queued: false, reason: "already-queued" }));
  return {
    authorize, propose,
    async run(patch = {}, fact = event) {
      await hook.events["turn.settled"]!(fact, {
        ...context, ...patch, continue: propose,
      } as unknown as HookContext<"turn.settled">);
    },
  };
}

it("binds the decision to one owner and a one-based ordinal without passing content or attributes", async () => {
  const { authorize, propose, run } = fixture();
  await run();
  expect(authorize).toHaveBeenCalledOnce();
  const input = authorize.mock.calls[0]![0];
  expect(input).toEqual({ sessionId: "loan", principal: "reader", issuer: "library", subject: "north", turn: 1 });
  expect(Object.isFrozen(input)).toBe(true);
  expect(propose).toHaveBeenCalledExactlyOnceWith("Verify the index");
});

it("skips a different channel, stale turn, mixed identity and work outside the root session", async () => {
  const { authorize, propose, run } = fixture();
  for (const patch of [
    { parentSessionId: "parent" }, { turn: null }, { turn: { ...context.turn, status: "running" } },
    { turn: { ...context.turn, id: "other" } }, { channel: { kind: "channel:email" } },
  ]) await run(patch);
  for (const change of [
    { parent: {} }, { schedule: {} }, { predecessor: {} }, { turn: { id: "another", sequence: 0 } },
    ...[1, 2, -1, 0.1, NaN, null, false].map(sequence => ({ turn: { id: "t", sequence } })),
  ]) await run({ session: { ...session, ...change } });
  for (const change of [
    { current: null }, { initiator: null }, { steeredBy: [owner] },
    ...[{ authenticator: "different" }, { principalType: "service" }, { principalId: "someone" },
      { subject: "south" }, { issuer: "elsewhere" }].map(patch => ({ current: { ...owner, ...patch } })),
  ]) await run({ session: { ...session, auth: { ...session.auth, ...change } } });
  for (const outcome of ["failed", "cancelled"] as const) {
    await run({}, { ...event, data: { ...event.data, outcome } });
  }
  await run({}, { ...event, data: { ...event.data, turnId: "other" } });
  await run({}, { ...event, scope: { turnId: "other" } });
  await run({}, { ...event, scope: { taskId: "child" } });
  expect(authorize).not.toHaveBeenCalled();
  expect(propose).not.toHaveBeenCalled();
});

it("fails closed on denial, errors and invalid setup", async () => {
  for (const authorize of [() => false, async () => { throw new Error("private diagnostic"); }]) {
    const test = fixture({ authorize });
    await test.run();
    expect(test.propose).not.toHaveBeenCalled();
  }
  for (const patch of [
    { authenticator: "" }, { message: " " }, { message: "x".repeat(8193) },
    { throughTurn: 0 }, { throughTurn: 1.5 }, { throughTurn: 101 },
  ]) expect(() => fixture(patch)).toThrow("Invalid service follow-up policy");
});

it("abandons a stalled decision and ignores a late permission", async () => {
  vi.useFakeTimers();
  try {
    let finish!: (allowed: boolean) => void;
    const { run, propose, authorize } = fixture({ authorize: () =>
      new Promise<boolean>(resolve => { finish = resolve; }) });
    const running = run();
    await vi.advanceTimersByTimeAsync(5000);
    await running;
    expect(authorize.mock.calls[0]![1].aborted).toBe(true);
    finish(true);
    await Promise.resolve();
    expect(propose).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it("publishes only a schema-approved, detached value to the chosen turn", async () => {
  const emitData = vi.fn();
  const report = { count: 2 };
  const publish = { ...options, kind: "report", scope: "turn" as const, id: "index",
    project: () => report, validate: (value: unknown) => {
      Object.assign(value as object, { count: 0 });
      return true;
    } };
  const invoke = async (change: Partial<Parameters<typeof sessionDataHook>[0]> = {}, patch = {}) =>
    sessionDataHook({ ...publish, ...change }).events["turn.settled"]!(event, {
      ...context, ...patch, emitData,
    } as unknown as HookContext<"turn.settled">);
  await invoke();
  report.count = 8;
  expect(emitData).toHaveBeenCalledExactlyOnceWith("report", { count: 2 }, { scope: "turn", id: "index" });
  emitData.mockClear();
  await invoke({}, { session: { ...session, auth: { ...session.auth, steeredBy: [owner] } } });
  await invoke({ authorize: () => false });
  await invoke({ validate: () => false });
  await invoke({ project: () => undefined });
  await invoke({ project: () => "x".repeat(8192) });
  await invoke({ project: () => { throw new Error("private diagnostic"); } });
  expect(emitData).not.toHaveBeenCalled();
  expect(() => sessionDataHook({ ...publish, kind: "../reports" })).toThrow("Invalid");
});
