/** 065. A single scoped GET tool through the real native catalog and a wire fixture. */
import { describe, expect, it, vi } from "vitest";
import { makeOutput, type GenOpts } from "@ever-zero/core";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";
import { createReadOperation, type ReadOperation } from "../src/index.js";

const owner = { application: "site", tenant: "north", principal: "reader" };
const parameter = (name: string) => ({ name, in: "path", required: true, schema: { type: "string" } });
const path = "/account/{account}/route/{route}";
const get = {
  operationId: "getRoute",
  parameters: [
    parameter("route"),
    { name: "details", in: "query", schema: { type: "boolean" } },
    { name: "q", in: "query", schema: { type: "string" } },
    { name: "page", in: "query", schema: { type: "integer" } },
  ],
};
const item = { parameters: [parameter("account")], get };
const document = { openapi: "3.1.1", paths: { [path]: item }, servers: [{ url: "https://other.invalid" }] };
const fixture = { route: "river" };
const publicAccess = { mode: "public" } as const;

function setup(overrides: Partial<ReadOperation> = {}) {
  const authorize = vi.fn(async () => true);
  const resolve = vi.fn(async () => "fixture");
  const transport = vi.fn<typeof fetch>(async () => Response.json({ distance: "3 km" }));
  const config: ReadOperation = {
    name: "distance", description: "Distance by route", baseUrl: "https://api.example.org/mount/v2/",
    operationId: "getRoute", document, bind: { account: "north" }, caller: () => owner, authorize,
    credential: { mode: "caller", name: "MAP_AUTH", resolve }, fetch: transport, ...overrides,
  };
  return { config, authorize, resolve, transport };
}

describe("reviewed API reads", () => {
  it("binds the actor and mount, encodes query values and rechecks authorization", async () => {
    const { config, resolve, authorize, transport } = setup();
    const tool = createReadOperation(config);
    const input = { ...fixture, q: "a & b/c", details: false, page: 0 };
    expect(await tool.execute!(input)).toEqual({ distance: "3 km" });
    const [url, options] = transport.mock.calls[0]!;
    expect(String(url)).toBe("https://api.example.org/mount/v2/account/north/route/river?details=false&q=a+%26+b%2Fc&page=0");
    expect(resolve).toHaveBeenCalledWith("MAP_AUTH", owner, expect.any(AbortSignal));
    expect(authorize).toHaveBeenCalledTimes(3);
    expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "error", cache: "no-store" });
    expect(new Headers(options?.headers).get("authorization")).toBe("Bearer fixture");
  });

  it("separates service and public access", async () => {
    const resolve = vi.fn(async () => "host");
    const app = setup({ credential: { mode: "application", name: "MAP_AUTH", resolve } });
    await createReadOperation(app.config).execute!(fixture);
    expect(resolve).toHaveBeenCalledWith("MAP_AUTH", { application: "site", tenant: "north" }, expect.any(AbortSignal));
    const guest = setup({ credential: publicAccess });
    await createReadOperation(guest.config).execute!(fixture);
    expect(new Headers(guest.transport.mock.calls[0]![1]?.headers).has("authorization")).toBe(false);
  });

  it("cannot supply a bound field or change the request path", async () => {
    const { config, resolve, transport } = setup();
    const read = createReadOperation(config);
    for (const bad of [
      {}, { ...fixture, account: "other" }, { ...fixture, authorization: "x" }, { ...fixture, page: 1.5 },
      ...["..", ".", "a/b", "a\\b", "a%2fb", "a#q", "//other.invalid", "path?query", ""].map(route => ({ route })),
    ]) await expect(read.execute!(bad)).rejects.toThrow("unavailable");
    expect(resolve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects ambiguous operations and schemas or paths it cannot enforce", () => {
    for (const paths of [
      { [path]: item, "/duplicate": { post: get } },
      { [path]: { ...item, get: { ...get, requestBody: {} } } },
      { [path]: { ...item, get: { ...get, parameters: [{ $ref: "external" }] } } },
      { [path]: { ...item, get: { ...get, parameters: [{ ...parameter("route"), schema: { type: "string", enum: ["a"] } }] } } },
      { [path]: { post: get } }, { [path + "/../escape"]: item },
    ]) expect(() => createReadOperation(setup({ document: { ...document, paths } }).config)).toThrow();
    expect(() => createReadOperation(setup({ baseUrl: "http://insecure.invalid" }).config)).toThrow();
  });

  it("stops on revocation, rotation to a different owner or missing credentials", async () => {
    let caller = owner;
    let allowed = true;
    const { config, transport } = setup({
      caller: () => caller, authorize: async () => allowed,
      credential: { mode: "caller", name: "KEY", async resolve() { allowed = false; return "token"; } },
    });
    const read = createReadOperation(config);
    await expect(read.execute!(fixture)).rejects.toThrow("unavailable");
    caller = { ...owner, principal: "changed" };
    await expect(read.execute!(fixture)).rejects.toThrow("unavailable");
    const hidden = setup({ credential: { mode: "caller", name: "KEY", async resolve() { throw new Error("private diagnostic"); } } });
    await expect(createReadOperation(hidden.config).execute!(fixture)).rejects.toThrow(/^API operation unavailable$/);
    expect(transport).not.toHaveBeenCalled();
    expect(hidden.transport).not.toHaveBeenCalled();
  });

  it("rejects unexpected responses and covers a stalled credential lookup with the same deadline", async () => {
    for (const response of [
      Response.redirect("https://different.invalid"), new Response("html"),
      Response.json({ secret: "denied" }, { status: 403 }), Response.json({ text: "x".repeat(20000) }),
      new Response("bad json", { headers: { "content-type": "application/json" } }),
    ]) {
      const { config } = setup({ fetch: async () => response });
      await expect(createReadOperation(config).execute!(fixture)).rejects.toThrow(/^API operation unavailable$/);
    }
    const stalled = setup({ timeoutMs: 15, credential: {
      mode: "application", name: "KEY", resolve: () => new Promise(() => {}),
    } });
    await expect(createReadOperation(stalled.config).execute!(fixture)).rejects.toThrow("unavailable");
    expect(stalled.transport).not.toHaveBeenCalled();
    const abort = setup({ signal: AbortSignal.abort() });
    await expect(createReadOperation(abort.config).execute!(fixture)).rejects.toThrow("unavailable");
    expect(abort.authorize).not.toHaveBeenCalled();
  });

  it("exposes one operation through the private catalog under its own grant", async () => {
    const { config, transport } = setup();
    const runtime = makeNativeRuntime({
      async generate(_prompt, opts?: GenOpts) {
        const tools = opts!.tools!;
        await tools.catalog_search!.execute!({ query: "distance" });
        const invoke = tools.catalog_call!.execute!;
        const name = "maps.distance";
        expect(await invoke({ name, input: { ...fixture, account: "forged" } })).toMatchObject({ ok: false });
        expect(await invoke({ name, input: fixture })).toEqual({ ok: true, data: { distance: "3 km" } });
        return makeOutput({
          plan: { type: "text", props: { text: "3 km" } },
          schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
        });
      },
      async *stream() {},
    }, {
      store: memorySessionStore(), scope: () => owner,
      composition: {
        select: ({ signal }) => ({ catalog: [{
          namespace: "maps", tool: createReadOperation({ ...config, signal }), usage: "Pass route",
        }] }),
        authorize: (_ctx, grant) => grant.name === "maps.distance",
      },
    });
    const session = await runtime.sessions.openSession({ kind: "in-process" });
    expect((await session.conversation.send("distance")).text).toBe("3 km");
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
