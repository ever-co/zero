/** 069 FR-007. Stream import is read-only and bound to the selected virtual names. */
import { expect, it, vi } from "vitest";
import { readWorkspaceFiles, type Selection } from "../src/index.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const select = (options?: Partial<Selection>): Selection => ({
  signal: new AbortController().signal, paths: ["notes/one.txt"], authorize: () => true, ...options,
});
const bytes = (text: string) => new TextEncoder().encode(text);
const chunks = (...items: Uint8Array[]) => new ReadableStream<Uint8Array>({
  start(controller) {
    for (const item of items) controller.enqueue(item);
    controller.close();
  },
});

it("imports selected files in deterministic order and decodes split Unicode once", async () => {
  const value = "\ufeffCafé 🌿";
  const data = bytes(value);
  const readFile = vi.fn(async () => chunks(data.subarray(0, -2), data.subarray(-2)));
  const authorize = vi.fn(() => true);
  const result = await readWorkspaceFiles({ readFile }, select({ authorize, paths: ["b", "a"] }));
  expect(result).toEqual([{ path: "a", text: value }, { path: "b", text: value }]);
  expect(authorize).toHaveBeenCalledTimes(3);
  expect(readFile).toHaveBeenCalledTimes(2);
});

it("requires a complete name set and repeated permission checks", async () => {
  const readFile = vi.fn(async () => chunks(bytes("private")));
  for (const paths of [["a", "a"], ["../other"], ["a", "a/b"], []]) {
    await expect(readWorkspaceFiles({ readFile }, select({ paths }))).rejects.toThrow();
  }
  await expect(readWorkspaceFiles({ readFile }, select({ authorize: () => false }))).rejects.toThrow("denied");
  expect(readFile).not.toHaveBeenCalled();
  const authorize = vi.fn(() => false).mockReturnValueOnce(true);
  await expect(readWorkspaceFiles({ readFile }, select({ authorize }))).rejects.toThrow("denied");
  expect(readFile).toHaveBeenCalledTimes(1);
});

it("refuses partial, malformed and oversized evidence", async () => {
  for (const value of [chunks(bytes("a\0")), chunks(Uint8Array.of(255)), null]) {
    await expect(readWorkspaceFiles({ readFile: async () => value }, select())).rejects.toThrow(value ? "invalid" : "storage");
  }
  const paths = Array.from({ length: 17 }, (_, i) => "n" + i);
  const readFile = async () => chunks(bytes("x".repeat(16_384)));
  await expect(readWorkspaceFiles({ readFile }, select({ paths }))).rejects.toThrow("limit");
  const cancel = vi.fn();
  const large = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(16_385)); }, cancel });
  await expect(readWorkspaceFiles({ readFile: async () => large }, select())).rejects.toThrow("limit");
  expect(cancel).toHaveBeenCalledOnce();
});

it("cancels a stalled stream and discards a late open even if the source ignores abort", async () => {
  for (const late of [false, true]) {
    const controller = new AbortController();
    const opened = deferred<ReadableStream<Uint8Array>>();
    const started = deferred<void>();
    const cancelled = deferred<void>();
    const stream = new ReadableStream<Uint8Array>({ cancel() { cancelled.resolve(); } });
    const result = readWorkspaceFiles({
      async readFile() { started.resolve(); return late ? opened.promise : stream; },
    }, select({ signal: controller.signal }));
    await started.promise;
    await new Promise(resolve => setTimeout(resolve, 0));
    controller.abort();
    await expect(result).rejects.toThrow("closed");
    opened.resolve(stream);
    await cancelled.promise;
  }
});
