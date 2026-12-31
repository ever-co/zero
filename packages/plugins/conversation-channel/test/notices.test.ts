import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createMemoryActionLedger } from "@ever-zero/runtime";
import { sqliteScheduleProvider } from "@ever-zero/runtime-native";
import { createNoticeDelivery, noticeReceipt, type NoticeGrant, type NoticeRequest } from "../src/index.js";

const { request, grant, cases } = JSON.parse(readFileSync(
  new URL("../../../../docs/specs/066-conversation-channels/notices-v1.json", import.meta.url), "utf8",
)) as {
  request: NoticeRequest;
  grant: NoticeGrant;
  cases: Array<{ name: string; request: Partial<NoticeRequest>; grant: Partial<NoticeGrant>; status: string }>;
};
const installation = { channel: grant.channel, audience: grant.audience };

for (const test of cases) {
  it("shared notice case " + test.name, async () => {
    const input = { ...request, ...test.request };
    const destination = { ...grant, ...test.grant };
    let time = 100;
    let calls = 0;
    const post = vi.fn(async () => test.name === "unconfirmed" ? "indeterminate" as const : "posted" as const);
    const deliver = createNoticeDelivery({
      ...installation, ledger: createMemoryActionLedger(), now: () => time, post,
      async authorize(subject) {
        expect(Object.isFrozen(subject)).toBe(true);
        expect(subject).not.toHaveProperty("text");
        if (++calls === 2) {
          if (test.name === "revoked") return;
          if (test.name === "rebind") return { ...destination, binding: "v2" };
          if (test.name === "redirect") return { ...destination, thread: "new" };
        }
        return destination;
      },
    });
    const result = await deliver(input, () => {
      if (test.name === "late") time = destination.expiresAt;
      return test.name !== "lease-lost";
    });
    expect(result).toBe(test.status);
    if (result === "posted" || result === "indeterminate") {
      expect(post).toHaveBeenCalledExactlyOnceWith(destination, input.text, noticeReceipt(input, destination).operation);
    } else expect(post).not.toHaveBeenCalled();
  });
}

it("protects the first destination and content across retries and rechecks access to receipts", async () => {
  let subscription: NoticeGrant | undefined = { ...grant };
  const post = vi.fn(async () => "posted" as const);
  const send = createNoticeDelivery({
    ...installation, ledger: createMemoryActionLedger(), now: () => 1,
    authorize: async () => subscription, post,
  });
  const active = () => true;
  expect(await send(request, active)).toBe("posted");
  subscription = { ...grant, expiresAt: 300 };
  expect(await send(request, active)).toBe("posted");
  expect(await send({ ...request, text: "changed" }, active)).toBe("conflict");
  expect(await send({ ...request, subscription: "other" }, active)).toBe("conflict");
  subscription = { ...grant, room: "new" };
  expect(await send(request, active)).toBe("conflict");
  subscription = undefined;
  expect(await send(request, active)).toBe("denied");
  expect(post).toHaveBeenCalledOnce();
});

it("limits UTF-8 bytes and snapshots mutable input before the first await", async () => {
  const post = vi.fn(async () => "posted" as const);
  const send = createNoticeDelivery({
    ...installation, ledger: createMemoryActionLedger(), now: () => 1, authorize: async () => grant, post,
  });
  const original = "📚".repeat(1024);
  const input = { ...request, text: original };
  const result = send(input, () => true);
  input.text = "replacement";
  expect(await result).toBe("posted");
  expect(post).toHaveBeenCalledWith(grant, original, expect.any(String));
  for (const text of [original + "a", "\ud800", "a\0b"]) {
    expect(await send({ ...request, text }, () => true)).toBe("invalid");
  }
  expect(post).toHaveBeenCalledOnce();
});

it("never resends after a timeout or during an overlapping delivery", async () => {
  let start!: () => void, finish!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const done = new Promise<void>(resolve => { finish = resolve; });
  const post = vi.fn(async () => {
    start();
    await done;
    throw new Error("transport timeout");
  });
  const send = createNoticeDelivery({
    ...installation, ledger: createMemoryActionLedger(), now: () => 1, authorize: async () => grant, post,
  });
  const first = send(request, () => true);
  await started;
  const second = send(request, () => true);
  finish();
  expect(await first).toBe("indeterminate");
  expect(["pending", "indeterminate"]).toContain(await second);
  expect(await send(request, () => true)).toBe("indeterminate");
  expect(post).toHaveBeenCalledOnce();
});

it("replays a scheduled notice when the first worker posted but lost its job acknowledgement", async () => {
  const { application, tenant, principal } = request;
  let time = 100;
  const now = () => time;
  const post = vi.fn(async () => "posted" as const);
  const send = createNoticeDelivery({
    ...installation, ledger: createMemoryActionLedger(), now, authorize: async () => grant, post,
  });
  const outcomes: string[] = [];
  const scheduler = await sqliteScheduleProvider({
    filename: ":memory:", application, retryMs: 10, now,
    async dispatch({ scope, occurrenceId, renew }) {
      outcomes.push(await send({ ...scope, subscription: request.subscription, occurrence: occurrenceId, text: request.text }, renew));
      if (outcomes.length === 1) throw new Error("lost job acknowledgement");
    },
  });
  try {
    expect(scheduler.declare({ application, tenant, principal },
      { id: "pickup", message: "private task instructions", when: { kind: "once", at: time } })).toBe(true);
    const first = await scheduler.tick();
    expect(first).toMatchObject([{ status: "retry" }]);
    time += 10;
    expect(await scheduler.tick()).toEqual([{ occurrenceId: first[0]!.occurrenceId, status: "delivered" }]);
    expect(outcomes).toEqual(["posted", "posted"]);
    expect(post).toHaveBeenCalledExactlyOnceWith(grant, request.text, expect.any(String));
  } finally { scheduler.close(); }
});
