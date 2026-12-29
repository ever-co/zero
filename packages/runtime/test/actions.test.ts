/** §7, §10, spec 058 FR-004. Host-owned mutations and shared action admission fixtures. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  authorizeAction, createMemoryActionLedger, createRuntime, createServerAction,
  type ActionIdentity, type ServerAction,
} from "../src/index.js";
import { makeFakeAgent, makeProviders } from "./fakes.js";

const fixtures = readFileSync(new URL("./fixtures/action-v1.tsv", import.meta.url), "utf8")
  .trimEnd().split(/\r?\n/).slice(1).map((row) => row.split("\t"));

describe("action-v1 admission", () => {
  it.each(fixtures)("%s", (_name, method, origin, tenant, principal, grants, csrf, key, status) => {
    expect(authorizeAction({
      expectedOrigin: "https://app.test", action: "save", method, origin: origin === "-" ? null : origin,
      identity: principal === "-" && tenant === "-" ? null : {
        tenantId: tenant === "-" ? "" : tenant,
        principalId: principal === "-" ? "" : principal,
        grants: grants.split(",").filter((grant: string) => grant !== "-"),
      },
      csrfVerified: csrf === "1", idempotencyKey: key === "-" ? null : key,
    })).toBe(Number(status));
  });
});

const origin = "https://app.test";
const url = origin + "/actions/save";
const headers = {
  origin, "content-type": "application/json", "x-csrf-token": "valid", "idempotency-key": "operation-1",
};
const actor: ActionIdentity = { principalId: "u", tenantId: "a", grants: ["save"] };
const input = z.object({ name: z.string().trim().min(1) }).strict();
type Input = z.output<typeof input>;

function request(extra: Record<string, string> = {}, body = '{"name":"  Ada  "}') {
  return new Request(url, { method: "POST", headers: { ...headers, ...extra }, body });
}

function setup(overrides: Partial<ServerAction<Input>> = {}) {
  const audit = vi.fn();
  const execute = vi.fn((data: Input) => ({ ok: true as const, data }));
  const invalidate = vi.fn();
  const options: ServerAction<Input> = {
    action: "save", url, input, authenticate: () => actor,
    verifyCsrf: (token) => token === "valid", ledger: createMemoryActionLedger(),
    audit, execute, invalidate, ...overrides,
  };
  return { handle: createServerAction(options), audit, execute, invalidate };
}

describe("createServerAction", () => {
  it("binds an exact route and checks method, origin, content type, session and CSRF before mutation", async () => {
    const { handle, audit, execute } = setup();
    expect((await handle(new Request(origin + "/actions/other"))).status).toBe(404);
    const head = await handle(new Request(url, { method: "HEAD" }));
    expect(head.status).toBe(405);
    expect(head.headers.get("allow")).toBe("POST");
    expect(head.body).toBeNull();
    expect((await handle(request({ origin: origin + ".other" }))).status).toBe(403);
    expect((await handle(request({ "content-type": "text/plain" }))).status).toBe(415);
    expect((await handle(request({ "content-encoding": "gzip" }))).status).toBe(415);
    expect((await handle(request({ "x-csrf-token": "" }))).status).toBe(403);
    expect((await handle(request({ "x-csrf-token": "wrong" }))).status).toBe(403);
    expect((await handle(request({ "idempotency-key": "" }))).status).toBe(400);
    expect((await setup({ authenticate: () => null }).handle(request())).status).toBe(401);
    expect(audit).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(() => setup({ url: "http://app.test/actions" })).toThrow();
    expect(() => setup({ url: origin + "/actions?token=example" })).toThrow();
  });

  it("bounds and validates UTF-8 JSON before admission to the ledger", async () => {
    const { handle, execute } = setup();
    for (const [body, status] of [
      ["{", 400], ["{}", 422], ['{"name":"a","admin":true}', 422], ["x".repeat(65537), 413],
    ] as const) {
      expect((await handle(request({}, body))).status).toBe(status);
    }
    const invalid = new Request(url, { method: "POST", headers, body: new Uint8Array([0xff]) });
    expect((await handle(invalid)).status).toBe(400);
    expect(execute).not.toHaveBeenCalled();
    expect((await handle(request())).status).toBe(200);
    expect(execute.mock.calls[0]?.[0]).toEqual({ name: "Ada" });
  });

  it("serializes concurrent effects, audits once, rejects key reuse and rechecks auth on replay", async () => {
    let identity = actor;
    const { handle, audit, execute, invalidate } = setup({ authenticate: () => identity });
    const first = await Promise.all([handle(request()), handle(request()), handle(request())]);
    for (const result of first) {
      expect(result.headers.get("cache-control")).toBe("private, no-store");
      expect(await result.json()).toEqual({ data: { name: "Ada" } });
    }
    expect(audit).toHaveBeenCalledTimes(1);
    expect(Object.keys(audit.mock.calls[0]?.[0]).sort()).toEqual(["action", "invocationId", "principalId", "tenantId"]);
    expect(audit.mock.invocationCallOrder[0]!).toBeLessThan(execute.mock.invocationCallOrder[0]!);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect((await handle(request({}, '{"name":"else"}'))).status).toBe(409);
    identity = { ...actor, grants: [] };
    expect((await handle(request())).status).toBe(403);
    identity = { ...actor, principalId: "other" };
    expect((await handle(request())).status).toBe(200);
    identity = { ...actor, tenantId: "b" };
    expect((await handle(request())).status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it("keeps actions isolated in a shared ledger and refuses capacity without evicting valid receipts", async () => {
    const ledger = createMemoryActionLedger({ maxEntries: 2 });
    const { handle, execute } = setup({ ledger });
    expect((await handle(request())).status).toBe(200);
    const other = setup({ ledger, action: "publish", authenticate: () => ({ ...actor, grants: ["publish"] }) });
    expect((await other.handle(request())).status).toBe(200);
    expect(other.execute).toHaveBeenCalledTimes(1);
    expect((await handle(request({ "idempotency-key": "operation-2" }))).status).toBe(503);
    expect((await handle(request())).status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("invalidates actual public views and retries only invalidation after a transient fault", async () => {
    const onCall = vi.fn();
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ onCall }) }), {
      webRoutes: { "/people": "public" },
    });
    const page = () => runtime.handle(new Request(origin + "/people"));
    await (await page()).text();
    expect((await page()).headers.get("x-ever-cache")).toBe("l1");
    let attempts = 0;
    const { handle, execute } = setup({
      async invalidate() {
        if (++attempts === 1) throw new Error("backend detail");
        await runtime.invalidate({ cause: "data", routes: ["/people"] });
      },
    });
    const pending = await handle(request());
    expect(pending.status).toBe(503);
    expect(await pending.json()).toEqual({ error: "invalidation-pending" });
    expect((await handle(request())).status).toBe(200);
    expect((await page()).headers.get("x-ever-cache")).toBe("miss");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(onCall).toHaveBeenCalledTimes(2);
  });

  it("requires a successful audit and isolates business rejection from ambiguous backend failure", async () => {
    const stopped = setup({ audit: () => { throw new Error("offline"); } });
    expect((await stopped.handle(request())).status).toBe(503);
    expect(stopped.execute).not.toHaveBeenCalled();
    const denied = setup({ execute: () => ({ ok: false, reason: "conflict" }) });
    expect((await denied.handle(request())).status).toBe(409);
    expect(denied.invalidate).not.toHaveBeenCalled();
    const execute = vi.fn(() => { throw new Error("confidential"); });
    const unknown = setup({ execute });
    const failure = await unknown.handle(request());
    expect(failure.status).toBe(500);
    expect(await failure.json()).toEqual({ error: "mutation-indeterminate" });
    expect((await unknown.handle(request())).status).toBe(500);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(unknown.invalidate).toHaveBeenCalledTimes(1);
  });
});
