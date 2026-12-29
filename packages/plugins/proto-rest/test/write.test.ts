/** 065 FR-004. Exact, host-owned confirmation with no remote response data exposed. */
import { describe, expect, it, vi } from "vitest";
import { createReadOperation, createWriteOperation, reviewWriteOperation, type WriteOperation, type WriteIntent } from "../src/index.js";

const properties = { label: { type: "string" }, region: { type: "string" }, notify: { type: "boolean" } };
const schema = { type: "object", properties, additionalProperties: false, required: ["region", "label"] };
function document(body: unknown = schema) {
  return {
    openapi: "3.1.1",
    paths: {
      "/projects/{project}/issues": {
        post: {
          operationId: "createIssue",
          parameters: [
            { name: "project", in: "path", required: true, schema: { type: "string" } },
            { name: "page", in: "query", schema: { type: "integer" } },
          ],
          requestBody: { required: true, content: { "application/json": { schema: body } } },
        },
      },
    },
  };
}

const caller = { application: "desk", tenant: "north", principal: "reader" };
const account = { account: "ops", generation: "v1" };
const request = { page: 0, body: { notify: false, label: "Trail & path" } };
const unavailable = "API operation unavailable";
function setup(extra: Partial<WriteOperation> = {}) {
  const authorize = vi.fn(async () => true);
  const resolve = vi.fn(async () => ({ ...account, token: "fixture" }));
  const confirmation = vi.fn(async ({ digest }: WriteIntent) => ({ digest, expiresAt: Date.now() + 60_000 }));
  const post = vi.fn<typeof fetch>(async () => Response.json({ private: "prohibited" }, { status: 202 }));
  const config: WriteOperation = {
    name: "issue", description: "File issue", baseUrl: "https://api.example.org/mount",
    document: document(), operationId: "createIssue", requestKey: "one", caller: () => caller,
    credential: { ...account, name: "HOST_ACCOUNT", mode: "caller", resolve },
    authorize, confirmation, bind: { project: "path" }, bindBody: { region: "north" }, fetch: post,
    ledger: { run: op => op.mutate() }, ...extra,
  };
  return { config, authorize, resolve, confirmation, post };
}

describe("specific API changes", () => {
  it("previews a change for the host without reserving it or reading a credential", async () => {
    const { config, post, confirmation, resolve, authorize } = setup();
    const proposal = await reviewWriteOperation(config, request);
    expect(proposal.target).toContain("/mount/projects/path/issues?page=0");
    expect(confirmation).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    confirmation.mockResolvedValue({ digest: proposal.digest, expiresAt: Date.now() + 60_000 });
    const operation = createWriteOperation(config);
    await expect(operation.execute!({ page: 1, body: request.body })).rejects.toThrow(unavailable);
    await expect(operation.execute!(request)).resolves.toEqual({ accepted: true });
    authorize.mockResolvedValue(false);
    await expect(reviewWriteOperation(config, request)).rejects.toThrow(unavailable);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("only sends the exact reviewed body, never returning the private response", async () => {
    const { config, confirmation, post, resolve } = setup();
    expect(await createWriteOperation(config).execute!(request)).toEqual({ accepted: true });
    const [url, options] = post.mock.calls[0]!;
    expect(String(url)).toBe("https://api.example.org/mount/projects/path/issues?page=0");
    const intent = confirmation.mock.calls[0]![0];
    expect(intent).toMatchObject({
      caller, account: "ops", generation: "v1", method: "POST", operationId: "createIssue",
      target: String(url), requestKey: "one", json: '{"label":"Trail & path","notify":false,"region":"north"}',
    });
    expect(Object.isFrozen(intent)).toBe(true);
    expect(intent.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(options).toMatchObject({ method: "POST", redirect: "error", credentials: "omit", body: intent.json });
    const headers = new Headers(options!.headers);
    expect(headers.get("idempotency-key")).toBe(intent.digest);
    expect(headers.get("authorization")).toBe("Bearer fixture");
    expect(resolve).toHaveBeenCalledWith("HOST_ACCOUNT", caller, expect.any(AbortSignal));
  });

  it("never supplies a user to an application broker", async () => {
    const { config, resolve } = setup();
    await createWriteOperation({ ...config, credential: { ...config.credential, mode: "application" } }).execute!(request);
    expect(resolve).toHaveBeenCalledWith("HOST_ACCOUNT", { application: "desk", tenant: "north" }, expect.any(AbortSignal));
  });

  it("refuses body overrides, missing fields, injection, undeclared properties and unsupported shapes", async () => {
    const { config, authorize, post } = setup();
    const tool = createWriteOperation(config);
    for (const body of [null, 1, [], {}, { label: 1 }, { label: "x", region: "south" },
      { label: "desk", notify: "true" }, { label: "x", more: 1 }, { label: "a\0b" }]) {
      await expect(tool.execute!({ body })).rejects.toThrow(unavailable);
    }
    for (const prop of ["project", "requestKey", "approval", "baseUrl", "authorization", "headers"]) {
      await expect(tool.execute!({ ...request, [prop]: "attempt" })).rejects.toThrow(unavailable);
    }
    for (const spec of [{ ...schema, additionalProperties: true }, { ...schema, required: ["wrong"] },
      { ...schema, minProperties: 1 }, { ...schema, properties: { ...properties, nested: { type: "object" } } }]) {
      expect(() => createWriteOperation({ ...config, document: document(spec) })).toThrow();
    }
    expect(() => createReadOperation({ ...config, authorize, credential: { mode: "public" } })).toThrow();
    expect(() => createWriteOperation({ ...config, requestKey: "" })).toThrow();
    expect(authorize).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("requires the same account, caller, endpoint, credential slot and payload as approved", async () => {
    const { config, post, confirmation } = setup();
    await createWriteOperation(config).execute!(request);
    const approved = confirmation.mock.calls[0]![0].digest;
    confirmation.mockImplementation(async () => ({ digest: approved, expiresAt: Date.now() + 60_000 }));
    const changes: Partial<WriteOperation>[] = [
      { caller: () => ({ ...caller, principal: "guest" }) }, { requestKey: "next" },
      { baseUrl: "https://other.example.org" }, { bind: { project: "trail" } }, { bindBody: { region: "east" } },
      { credential: { ...config.credential, name: "OTHER" } },
      { credential: { ...config.credential, mode: "application" } },
      { credential: { ...config.credential, generation: "v2" } },
    ];
    for (const change of changes) {
      await expect(createWriteOperation({ ...config, ...change }).execute!(request)).rejects.toThrow(unavailable);
    }
    await expect(createWriteOperation(config).execute!({ body: request.body })).rejects.toThrow(unavailable);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("rechecks the current actor, grant, approval and account after credential resolution", async () => {
    for (const outcome of ["revoked", "changed", "expired", "reconnected", "aborted"]) {
      const stop = new AbortController();
      let active = caller;
      const { config, resolve, authorize, confirmation, post } = setup({ caller: () => active, signal: stop.signal });
      resolve.mockImplementation(async () => {
        if (outcome === "revoked") authorize.mockResolvedValue(false);
        if (outcome === "changed") active = { ...caller, principal: "other" };
        if (outcome === "expired") confirmation.mockImplementation(async ({ digest }) => ({ digest, expiresAt: 1 }));
        if (outcome === "aborted") stop.abort();
        return { ...account, generation: outcome === "reconnected" ? "v2" : "v1", token: "fixture" };
      });
      await expect(createWriteOperation(config).execute!(request)).rejects.toThrow(unavailable);
      expect(post).not.toHaveBeenCalled();
    }
  });

  it("does not release acknowledgements to a revoked principal", async () => {
    const { config, authorize, post } = setup();
    post.mockImplementationOnce(async () => {
      authorize.mockResolvedValue(false);
      return new Response(null, { status: 204 });
    });
    await expect(createWriteOperation(config).execute!(request)).rejects.toThrow(unavailable);
    expect(post).toHaveBeenCalledTimes(1);
  });
});
