/** 058/059. Cross-worker action admission, interruption and recovery on real SQLite files. */
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ConversationControls } from "@ever-zero/core";
import { createConversationAction } from "../../src/actions/conversation.js";
import { failure, type ActionOperation } from "../../src/actions/ledger.js";
import { createSqliteActionLedger } from "../../src/actions/sqlite-ledger.js";

const key = { scope: "private-server-binding-and-actor", fingerprint: "private-input-fingerprint" };
const success = { status: 200, body: '{"data":"saved"}', invalidate: true };
const settled = { ...success, invalidate: false };

function operation(overrides: Partial<ActionOperation> = {}): ActionOperation {
  return { ...key, mutate: async () => success, invalidate: async () => {}, ...overrides };
}

function barrier() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

describe("shared SQLite action ledger", () => {
  it("reserves across connections, rejects conflicts, and replays settled results after restart", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-receipts-"));
    const filename = join(dir.path, "actions.db");
    const a = await createSqliteActionLedger({ filename });
    const b = await createSqliteActionLedger({ filename });
    const hold = barrier();
    const mutate = vi.fn(async () => { await hold.wait; return success; });
    const invalidate = vi.fn(async () => {});
    const action = operation({ mutate, invalidate });
    try {
      const first = a.run(action);
      expect(b.inspect(key)?.id).toBeTruthy();
      expect(await b.run(action)).toEqual(failure(503, "mutation-pending"));
      expect(await b.run({ ...action, fingerprint: "changed" })).toEqual(failure(409, "idempotency-conflict"));
      expect(b.inspect({ ...key, fingerprint: "changed" })).toBeUndefined();
      // No transaction spans the held mutation. Unrelated scopes can settle.
      expect(await b.run(operation({ scope: "other" }))).toEqual(settled);
      hold.release();
      expect(await first).toEqual(settled);
      expect(b.inspect(key)).toBeUndefined();
      expect(await b.run(action)).toEqual(settled);
    } finally { hold.release(); a.close(); b.close(); }

    const reopened = await createSqliteActionLedger({ filename });
    try {
      expect(await reopened.run(action)).toEqual(settled);
      expect(mutate).toHaveBeenCalledOnce();
      expect(invalidate).toHaveBeenCalledOnce();
    } finally { reopened.close(); }
    const bytes = readFileSync(filename);
    expect(bytes.includes(key.scope)).toBe(false);
    expect(bytes.includes(key.fingerprint)).toBe(false);
  });

  it("retains failed invalidation beyond capacity and retries only invalidation after reopening", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-receipts-"));
    let time = 0;
    const config = { filename: join(dir.path, "db"), retentionMs: 100, maxEntries: 1, now: () => time };
    const mutate = vi.fn(async () => success);
    const invalidate = vi.fn(async () => {}).mockRejectedValueOnce(new Error("private diagnostic"));
    const action = operation({ mutate, invalidate });
    const a = await createSqliteActionLedger(config);
    try {
      expect(await a.run(action)).toEqual(failure(503, "invalidation-pending"));
    } finally { a.close(); }
    time = 100_000;
    const b = await createSqliteActionLedger(config);
    const other = operation({ scope: "new" });
    try {
      expect(await b.run(other)).toEqual(failure(503, "receipt-capacity"));
      expect(await b.run(action)).toEqual(settled);
      time += 99;
      expect(await b.run(action)).toEqual(settled);
      expect(await b.run(other)).toEqual(failure(503, "receipt-capacity"));
      time++;
      expect(await b.run(other)).toEqual(settled);
      expect(mutate).toHaveBeenCalledOnce();
      expect(invalidate).toHaveBeenCalledTimes(2);
    } finally { b.close(); }
  });

  it("fences stale invalidation completions and admits a replacement only after expiry", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-receipts-"));
    let time = 100;
    const config = { filename: join(dir.path, "db"), now: () => time, invalidationLeaseMs: 10 };
    const a = await createSqliteActionLedger(config);
    const b = await createSqliteActionLedger(config);
    const entered = barrier();
    const hold = barrier();
    const mutate = vi.fn(async () => success);
    const invalidate = vi.fn(async () => {}).mockImplementationOnce(async () => {
      entered.release();
      await hold.wait;
    });
    const action = operation({ mutate, invalidate });
    try {
      const first = a.run(action);
      await entered.wait;
      time = 109;
      expect(await b.run(action)).toEqual(failure(503, "invalidation-pending"));
      time++;
      expect(await b.run(action)).toEqual(settled);
      hold.release();
      expect(await first).toEqual(failure(503, "invalidation-pending"));
      expect(await a.run(action)).toEqual(settled);
      expect(mutate).toHaveBeenCalledOnce();
      expect(invalidate).toHaveBeenCalledTimes(2);
    } finally { hold.release(); a.close(); b.close(); }
  });

  it("preserves an interrupted external effect until explicit verified recovery", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-receipts-"));
    let time = 0;
    const config = { filename: join(dir.path, "db"), maxEntries: 1, retentionMs: 5, now: () => time };
    const a = await createSqliteActionLedger(config);
    const mutate = vi.fn(async () => {
      // The external effect committed, then the worker lost its store before recording the result.
      a.close();
      return success;
    });
    const invalidate = vi.fn(async () => {});
    const action = operation({ mutate, invalidate });
    await expect(a.run(action)).rejects.toThrow();
    time = 1_000_000;
    const b = await createSqliteActionLedger(config);
    try {
      expect(await b.run(action)).toEqual(failure(503, "mutation-pending"));
      expect(await b.run(operation({ scope: "new" }))).toEqual(failure(503, "receipt-capacity"));
      const reservation = b.inspect(key)!;
      expect(reservation.startedAt).toBe(0);
      expect(b.reconcile(key, { ...reservation, id: "stale" })).toBe(false);
      expect(b.reconcile({ ...key, fingerprint: "other" }, reservation)).toBe(false);
      expect(b.reconcile(key, reservation, settled)).toBe(true);
      expect(b.reconcile(key, reservation)).toBe(false);
      expect(await b.run(action)).toEqual(settled);
      expect(mutate).toHaveBeenCalledOnce();
      expect(invalidate).toHaveBeenCalledOnce();
    } finally { b.close(); }
  });

  it("prevents a late writer from undoing an indeterminate recovery decision", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-receipts-"));
    const filename = join(dir.path, "db");
    const a = await createSqliteActionLedger({ filename });
    const b = await createSqliteActionLedger({ filename });
    const hold = barrier();
    const mutate = vi.fn(async () => { await hold.wait; return success; });
    const invalidate = vi.fn(async () => {});
    const action = operation({ mutate, invalidate });
    try {
      const late = a.run(action);
      expect(b.reconcile(key, b.inspect(key)!)).toBe(true);
      expect(await b.run(action)).toEqual(failure(500, "mutation-indeterminate"));
      hold.release();
      expect(await late).toEqual(failure(503, "reservation-lost"));
      expect(await a.run(action)).toEqual(failure(500, "mutation-indeterminate"));
      expect(mutate).toHaveBeenCalledOnce();
      expect(invalidate).toHaveBeenCalledOnce();
    } finally { hold.release(); a.close(); b.close(); }
  });

  it("bounds stored outcomes, redacts exceptions and distinguishes business rejection", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-receipts-"));
    const filename = join(dir.path, "db");
    const ledger = await createSqliteActionLedger({ filename });
    const invalidate = vi.fn(async () => {});
    try {
      const invalid = [
        async () => { throw new Error("private diagnostic"); },
        async () => ({ ...success, body: "😀".repeat(16_385) }),
        async () => ({ ...success, status: 100 }),
      ];
      for (const [index, attempt] of invalid.entries()) {
        const mutate = vi.fn(attempt);
        const op = operation({ scope: String(index), mutate, invalidate });
        expect(await ledger.run(op)).toEqual(failure(500, "mutation-indeterminate"));
        expect(await ledger.run(op)).toEqual(failure(500, "mutation-indeterminate"));
        expect(mutate).toHaveBeenCalledOnce();
      }
      const denied = failure(403, "forbidden");
      const action = operation({ mutate: async () => denied, invalidate });
      expect(await ledger.run(action)).toEqual(denied);
      expect(await ledger.run(action)).toEqual(denied);
      expect(invalidate).toHaveBeenCalledTimes(invalid.length);
    } finally { ledger.close(); }
    expect(readFileSync(filename).includes("private diagnostic")).toBe(false);
  });

  it("rejects ephemeral storage, invalid admission bounds and a broken clock", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-receipts-"));
    const filename = join(dir.path, "db");
    await expect(createSqliteActionLedger({ filename: ":memory:" })).rejects.toThrow(/path/);
    await expect(createSqliteActionLedger({ filename, maxEntries: 0 })).rejects.toThrow(/limits/);
    await expect(createSqliteActionLedger({ filename, retentionMs: -1 })).rejects.toThrow(/limits/);
    await expect(createSqliteActionLedger({ filename, invalidationLeaseMs: NaN })).rejects.toThrow(/limits/);
    let time = NaN;
    const ledger = await createSqliteActionLedger({ filename, now: () => time });
    try {
      await expect(ledger.run(operation())).rejects.toThrow(/clock/);
      time = 1;
      expect(await ledger.run(operation())).toEqual(settled);
    } finally { ledger.close(); }
  });
});

it("rechecks grants and scopes a private conversation replay to the binding and principal", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-receipts-"));
  const filename = join(dir.path, "db");
  const origin = "https://app.test";
  const url = origin + "/actions/send";
  const request = (message = "hello") => new Request(url, {
    method: "POST",
    headers: {
      origin, "content-type": "application/json", "x-csrf-token": "valid", "idempotency-key": "operation-1",
    },
    body: JSON.stringify({ message }),
  });
  const a = await createSqliteActionLedger({ filename });
  const b = await createSqliteActionLedger({ filename });
  let grants = ["send"];
  let principalId = "alice";
  const accepted = vi.fn();
  const invalidate = vi.fn();
  const send = vi.fn<ConversationControls["send"]>(async (_message, options) => {
    await options?.onAccepted?.("private-receipt");
    return { receipt: "private-receipt", text: "reply", interactions: [], status: "completed", ended: false };
  });
  const action = (ledger: typeof a, binding = "one") => createConversationAction({
    ledger, binding, url, action: "send", accepted, invalidate,
    authenticate: () => ({ tenantId: "tenant", principalId, grants }),
    verifyCsrf: token => token === "valid",
    audit() {},
    async resolve() {
      return { send, async cancel() {}, async respond() { throw new Error("unsupported"); } };
    },
  });
  try {
    const reply = await action(a)(request());
    expect(reply.headers.get("cache-control")).toBe("private, no-store");
    expect(await reply.json()).toEqual({ data: { status: "completed", text: "reply" } });
    expect((await action(b)(request())).status).toBe(200);
    expect((await action(b)(request("different"))).status).toBe(409);
    grants = [];
    expect((await action(b)(request())).status).toBe(403);
    expect(send).toHaveBeenCalledOnce();
    expect(accepted).toHaveBeenCalledOnce();
    expect(invalidate).toHaveBeenCalledOnce();
    grants = ["send"];
    principalId = "bob";
    expect((await action(b)(request())).status).toBe(200);
    expect((await action(a, "two")(request())).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(3);
  } finally { a.close(); b.close(); }
  expect(readFileSync(filename).includes("private-receipt")).toBe(false);
});
