/** 065 FR-006. Refresh, reconnect and revocation without a live credential store. */
import { describe, expect, it, vi } from "vitest";
import { createReadOperation, createWriteOperation } from "@ever-zero/proto-rest";
import { createMemoryActionLedger } from "@ever-zero/runtime";
import { bindAccount, type Account, type AccountOptions, type Access } from "../src/index.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const subject = { application: "desk", tenant: "north", principal: "reader" };
const account: Account = { name: "ACCESS", mode: "caller", subject, account: "team", generation: "v1" };
const active = (): Access => ({ account: account.account, generation: account.generation, expiresAt: Date.now() + 60_000, token: "fixture" });
const signal = AbortSignal.timeout(60_000);

describe("account binding", () => {
  it("renews once across two operations and lets one waiter leave", async () => {
    const ready = deferred<void>();
    const finish = deferred<void>();
    const issue = vi.fn<AccountOptions["issue"]>(async (_, { refresh }) => {
      if (!refresh) return { ...active(), expiresAt: 0 };
      ready.resolve();
      await finish.promise;
      return active();
    });
    const credentials = bindAccount({ ...account, current: async () => true, issue });
    const first = new AbortController();
    const read = credentials.read.resolve("ACCESS", subject, first.signal);
    await ready.promise;
    const write = credentials.write.resolve("ACCESS", subject, signal);
    first.abort();
    expect(await read).toBeUndefined();
    finish.resolve();
    expect(await write).toMatchObject({ account: "team", generation: "v1" });
    expect(issue.mock.calls.map(([, o]) => o.refresh)).toEqual([false, true]);
  });

  it("skips an exchange for the wrong caller, tenant, slot, app or an aborted request", async () => {
    const issue = vi.fn(async () => active());
    const { read } = bindAccount({ ...account, current: async () => true, issue });
    expect(await read.resolve("OTHER", subject, signal)).toBeUndefined();
    expect(await read.resolve("ACCESS", subject, AbortSignal.abort())).toBeUndefined();
    for (const mismatch of [{ principal: "other" }, { tenant: "other" }, { application: "other" }]) {
      expect(await read.resolve("ACCESS", { ...subject, ...mismatch }, signal)).toBeUndefined();
    }
    expect(issue).not.toHaveBeenCalled();
    expect(() => bindAccount({ ...account, mode: "application", issue, current: async () => true })).toThrow();
  });

  it("fences an in-flight renewal when the same account reconnects", async () => {
    let generation = "v1";
    const current = async (binding: Account) => binding.generation === generation;
    const issue: AccountOptions["issue"] = async (bound, { refresh }) => {
      if (!refresh) return { ...active(), generation: bound.generation, expiresAt: 0 };
      generation = "v2";
      return { ...active(), generation: bound.generation };
    };
    const previous = bindAccount({ ...account, issue, current });
    expect(await previous.read.resolve("ACCESS", subject, signal)).toBeUndefined();
    expect(await previous.current()).toBe(false);
    const next = bindAccount({ ...account, generation, issue, current });
    expect(await next.read.resolve("ACCESS", subject, signal)).toBe("fixture");
    expect(await previous.write.resolve("ACCESS", subject, signal)).toBeUndefined();
  });

  it("refuses a stale, malformed or mismatched exchange and conceals broker failures", async () => {
    for (const value of [{ account: "other" }, { generation: "other" }, { expiresAt: 1 }, { token: "a\nb" }]) {
      const issue = vi.fn(async () => ({ ...active(), ...value }));
      const { read } = bindAccount({ ...account, current: async () => true, issue });
      expect(await read.resolve("ACCESS", subject, signal)).toBeUndefined();
      expect(issue).toHaveBeenCalledTimes("expiresAt" in value ? 2 : 1);
    }
    const { read } = bindAccount({ ...account, current: async () => true, issue: async () => { throw new Error("private"); } });
    expect(await read.resolve("ACCESS", subject, signal)).toBeUndefined();
  });

  it("uses both credentials on an application identity and never refreshes to retry a rejected write", async () => {
    const issue = vi.fn(async () => active());
    const owner = { application: "desk", tenant: "north" };
    const credentials = bindAccount({ ...account, mode: "application", subject: owner, current: async () => true, issue });
    const schema = {
      type: "object", properties: { title: { type: "string" } }, required: ["title"], additionalProperties: false,
    };
    const requestBody = { required: true, content: { "application/json": { schema } } };
    const paths = { "/labels": { get: { operationId: "list" }, post: { operationId: "add", requestBody } } };
    const transport = vi.fn<typeof fetch>(async (_url, init) => init?.method === "GET"
      ? Response.json([]) : new Response(null, { status: 401 }));
    const config = {
      document: { openapi: "3.1.1", paths }, name: "label", description: "Handle labels",
      baseUrl: "https://api.example.org", caller: () => subject, fetch: transport, authorize: credentials.current,
    };
    const read = createReadOperation({ ...config, credential: credentials.read, operationId: "list" });
    const write = createWriteOperation({
      ...config, credential: credentials.write, operationId: "add", ledger: createMemoryActionLedger(),
      requestKey: "one", confirmation: async ({ digest }) => ({ digest, expiresAt: Date.now() + 60_000 }),
    });
    expect(await read.execute!({})).toEqual([]);
    for (let i = 0; i < 2; i++) await expect(write.execute!({ body: { title: "red" } })).rejects.toThrow("unavailable");
    expect(issue).toHaveBeenCalledTimes(2);
    expect(transport).toHaveBeenCalledTimes(2);
  });
});
