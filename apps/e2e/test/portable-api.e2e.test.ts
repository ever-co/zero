/** 065 FR-005. A restarted API host must never infer that a timed-out effect did not happen. */
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWriteOperation, type WriteOperation } from "@ever-zero/proto-rest";
import { createSqliteActionLedger, type ActionLedger } from "@ever-zero/runtime";
import { expect, it, vi } from "vitest";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const request = { body: { label: "private trail" } };
function host(ledger: ActionLedger, fetch: typeof globalThis.fetch, overrides: Partial<WriteOperation> = {}) {
  const account = { account: "org", generation: "grant-1" };
  const schema = {
    type: "object", properties: { label: { type: "string" } }, required: ["label"], additionalProperties: false,
  };
  const post = { operationId: "addLabel", requestBody: { required: true, content: { "application/json": { schema } } } };
  return createWriteOperation({
    document: { openapi: "3.1.1", paths: { "/labels": { post } } },
    name: "label", description: "Save a label", operationId: "addLabel", baseUrl: "https://api.example.org",
    caller: () => ({ application: "desk", tenant: "north", principal: "reader" }),
    authorize: async () => true,
    confirmation: async ({ digest }) => ({ digest, expiresAt: Date.now() + 60_000 }),
    credential: { ...account, mode: "caller", name: "OPS", resolve: async () => ({ ...account, token: "fixture" }) },
    requestKey: "one", ledger, fetch, ...overrides,
  }).execute!;
}

it("reserves one POST across two workers and authenticates a reopened acknowledgement", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-api-"));
  const filename = join(dir.path, "actions.db");
  const started = deferred<void>();
  const finish = deferred<Response>();
  const transport = vi.fn<typeof fetch>(async () => { started.resolve(); return finish.promise; });
  const a = await createSqliteActionLedger({ filename });
  const b = await createSqliteActionLedger({ filename });
  try {
    const first = host(a, transport)(request);
    await started.promise;
    await expect(host(b, transport)(request)).rejects.toThrow("unavailable");
    finish.resolve(Response.json({ private: "forbidden-result" }));
    expect(await first).toEqual({ accepted: true });
  } finally { a.close(); b.close(); }

  const c = await createSqliteActionLedger({ filename });
  try {
    expect(await host(c, transport)(request)).toEqual({ accepted: true });
    await expect(host(c, transport)({ body: { label: "different" } })).rejects.toThrow("unavailable");
    await expect(host(c, transport, { baseUrl: "https://other.example.org" })(request)).rejects.toThrow("unavailable");
    await expect(host(c, transport, { authorize: async () => false })(request)).rejects.toThrow("unavailable");
    await expect(host(c, transport, { confirmation: async () => undefined })(request)).rejects.toThrow("unavailable");
    expect(transport).toHaveBeenCalledTimes(1);
  } finally { c.close(); }
  expect(readFileSync(filename, "utf8")).not.toMatch(/private trail|forbidden-result|fixture|grant-1|reader/);
});

it.each(["timeout", "error", "redirect"])("fences an uncertain POST across restart after %s", async failure => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-api-"));
  const filename = join(dir.path, "actions.db");
  const transport = vi.fn<typeof fetch>(async (_url, init) => {
    if (failure === "timeout") await new Promise<void>(resolve => {
      init!.signal!.addEventListener("abort", () => resolve(), { once: true });
    });
    if (failure === "redirect") return Response.redirect("https://other.example.org");
    throw new Error("backend diagnostic");
  });
  const first = await createSqliteActionLedger({ filename });
  try {
    await expect(host(first, transport, { timeoutMs: 300 })(request)).rejects.toThrow("API operation unavailable");
    await new Promise(resolve => setImmediate(resolve));
  } finally { first.close(); }
  const second = await createSqliteActionLedger({ filename });
  try {
    await expect(host(second, transport)(request)).rejects.toThrow("API operation unavailable");
    expect(transport).toHaveBeenCalledTimes(1);
  } finally { second.close(); }
});
