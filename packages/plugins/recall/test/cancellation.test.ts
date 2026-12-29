import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRecall, type RecallOptions } from "../src/index.js";

const scope = { application: "site", tenant: "north", principal: "alex" };
const input = { query: "tea" };
const allow = () => true;
const http = vi.fn<typeof fetch>();
const secret = vi.fn(() => "offline-value");

function open(options: Partial<RecallOptions> = {}) {
  return createRecall({ scope, allow, timeoutMs: 200, source: { kind: "mem0", secret }, ...options });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", http.mockReset());
  secret.mockClear();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("includes the permission check in the deadline and does not continue after a late grant", async () => {
  let clear!: () => void;
  const waiting = new Promise<boolean>(resolve => { clear = () => resolve(true); });
  const result = open({ allow: () => waiting }).search(input);
  const failure = expect(result).rejects.toMatchObject({ code: "timeout" });
  await vi.advanceTimersByTimeAsync(201);
  await failure;
  clear();
  await vi.advanceTimersByTimeAsync(1);
  expect(secret).not.toHaveBeenCalled();
  expect(http).not.toHaveBeenCalled();
});

it("aborts a stalled transport and suppresses the underlying reason", async () => {
  http.mockImplementationOnce(() => new Promise(() => {}));
  const caller = new AbortController();
  const result = open().search(input, caller.signal);
  await vi.advanceTimersByTimeAsync(0);
  const signal = http.mock.calls[0]![1]!.signal!;
  caller.abort(new Error("private cancellation"));
  await expect(result).rejects.toMatchObject({ code: "cancelled", message: "Recall failed (cancelled)." });
  expect(signal.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it("cancels the reader of a stalled successful response on timeout", async () => {
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({ cancel });
  http.mockResolvedValueOnce(new Response(body, { headers: { "Content-Type": "application/json" } }));
  const failure = expect(open().search(input)).rejects.toMatchObject({ code: "timeout" });
  await vi.advanceTimersByTimeAsync(201);
  await failure;
  expect(cancel).toHaveBeenCalledOnce();
  expect(http.mock.calls[0]![1]!.signal?.aborted).toBe(true);
});

it("prevents a late credential resolution from sending an already cancelled request", async () => {
  let complete!: () => void;
  const pending = new Promise<string>(resolve => { complete = () => resolve("offline-value"); });
  const caller = new AbortController();
  const result = open({ source: { kind: "mem0", secret: () => pending } }).search(input, caller.signal);
  await vi.advanceTimersByTimeAsync(0);
  caller.abort();
  await expect(result).rejects.toMatchObject({ code: "cancelled" });
  complete();
  await vi.advanceTimersByTimeAsync(1);
  expect(http).not.toHaveBeenCalled();
});
