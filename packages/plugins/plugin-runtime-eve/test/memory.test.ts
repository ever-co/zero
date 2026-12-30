/** 064 FR-010. Public provider callbacks with a host index and receipt store. */
import { expect, it, vi } from "vitest";
import { createMemoryActionLedger } from "@ever-zero/runtime";
import { scopedMemory, type MemoryCapture, type ScopedMemoryOptions } from "../src/memory.js";

function fixture() {
  const identity = { principalId: "reader", principalType: "user", attributes: {}, authenticator: "host" };
  const turn = { id: "turn", sequence: 1, input: [] };
  const session = { id: "local", auth: { current: identity, initiator: identity }, turn };
  const grant = { tenant: "one", principal: "reader" };
  const options: ScopedMemoryOptions = {
    application: "library-private", slot: "books",
    async identify() { return grant; },
    query() { return { query: "tea", limit: 3 }; },
    async lookup(scope) {
      return {
        source: { kind: "lexical", notes: [
          { scope, id: "private-name", text: "Green tea" },
          { scope: { ...scope, tenant: "other" }, id: "other-name", text: "Black tea" },
        ] },
        allow: () => true,
      };
    },
  };
  const abort = new AbortController();
  const address = { abortSignal: abort.signal, session, channel: { kind: "http" as const, metadata: {} } };
  async function open(changes: Partial<ScopedMemoryOptions> = {}) {
    const definition = scopedMemory({ ...options, ...changes });
    const value = await definition.scope(address);
    if (!value) throw new Error("Missing test scope");
    const scope = { value, namespace: definition.namespace, key: "resolved" };
    const operation = { abortSignal: abort.signal, turn, session, operationId: "example",
      messages: [], memory: { scope, slot: "books" } };
    const read = definition.provider.recall["turn.started"];
    return { definition, operation, read, capture: definition.provider.capture };
  }
  return { open, options, grant, abort, address, identity };
}

it("returns only private evidence for the current owner and a stable opaque ID", async () => {
  const { open, address, identity, grant } = fixture();
  const { definition, operation, read, capture } = await open();
  expect(capture).toBeUndefined();
  const result = await read(operation);
  expect(result?.messages).toHaveLength(1);
  expect(result?.messages[0]?.content).toContain("Green tea");
  expect(JSON.stringify(result)).not.toMatch(/Black tea|private-name|reader|score/);
  expect(await read(operation)).toEqual(result);
  for (const auth of [{ current: null, initiator: null }, { current: identity, initiator: identity, steeredBy: [identity] }]) {
    expect(await definition.scope({ ...address, session: { ...address.session, auth } })).toBeNull();
  }
  await expect(read({ ...operation, memory: { ...operation.memory, slot: "another" } })).rejects.toThrow("unavailable");
  grant.tenant = "other";
  await expect(read(operation)).rejects.toThrow("unavailable");
});

it("does no lookup without a projection, rejects aborts and rechecks access during lookup", async () => {
  const { open, options, abort, grant } = fixture();
  const lookup = vi.fn(options.lookup);
  const empty = await open({ query: () => undefined, lookup });
  expect(await empty.read(empty.operation)).toBeNull();
  expect(lookup).not.toHaveBeenCalled();
  const attempt = await open({ async lookup(scope, signal) {
    grant.principal = "other";
    return options.lookup(scope, signal);
  } });
  await expect(attempt.read(attempt.operation)).rejects.toThrow("unavailable");
  abort.abort();
  await expect(empty.read(empty.operation)).rejects.toThrow("unavailable");
});

function writer() {
  return {
    ledger: createMemoryActionLedger(),
    authorize: vi.fn<MemoryCapture["authorize"]>(async () => true),
    store: vi.fn<MemoryCapture["store"]>(async () => {}),
    completed: vi.fn(() => "approved fact"),
    compaction: () => "approved summary",
  };
}

it("binds completion and pre-compaction writes to separate operation receipts", async () => {
  const { open } = fixture();
  const sink = writer();
  const { capture, operation } = await open({ capture: sink });
  const complete = capture!["turn.completed"]!;
  const compact = capture!["compaction.requested"]!;
  const summary = { ...operation, compaction: { modelId: "local", usageInputTokens: 10 } };
  await complete(operation);
  await complete(operation);
  await compact(summary);
  await compact(summary);
  expect(sink.store).toHaveBeenCalledTimes(2);
  const [a, b] = sink.store.mock.calls.map(([write]) => write);
  expect(a?.operationId).not.toBe(b?.operationId);
  expect(a?.text).toBe("approved fact");
  expect(b?.text).toBe("approved summary");
  sink.completed.mockReturnValue("changed fact");
  await expect(complete(operation)).rejects.toThrow("unavailable");
  expect(sink.store).toHaveBeenCalledTimes(2);
});

it("rejects uncertain compaction attempts on replay and blocks revoked writes", async () => {
  const { open } = fixture();
  const sink = writer();
  const { capture, operation } = await open({ capture: sink });
  sink.store.mockRejectedValueOnce(new Error("private provider details"));
  const summary = { ...operation, compaction: { modelId: "local", usageInputTokens: null } };
  for (let i = 0; i < 2; i++) {
    await expect(capture!["compaction.requested"]!(summary)).rejects.toThrow("Private memory operation unavailable");
  }
  sink.authorize.mockResolvedValue(false);
  await expect(capture!["turn.completed"]!(operation)).rejects.toThrow("unavailable");
  expect(sink.store).toHaveBeenCalledOnce();
});
