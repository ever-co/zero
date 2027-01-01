/** 065. Installed Connect SDK, an offline exchange transport and no deployment credentials. */
import { registrationRecords } from "./registration-records.js";
import { bindRegistration } from "../src/index.js";
import { afterEach, expect, it, vi } from "vitest";
import { bindConnectAccount, bindConnectSubscription, connectEvents, type ConnectAccount } from "../src/connect.js";

const subject = { application: "desk", tenant: "north", principal: "reader" };
const config: ConnectAccount = {
  account: "team", generation: "1", mode: "caller", name: "API", subject,
  connector: "issues/site", installation: "install", scopes: ["read"], userId: "member",
  current: async () => true,
  getAuthHeaders: () => ({ "x-test": "fixture" }),
};
const result = {
  token: "fixture", connector: { uid: "issues/site", id: "connector", type: "oauth" },
  installationId: config.installation, externalSubject: "team", expiresAt: Date.now() + 60_000,
};
const signal = AbortSignal.timeout(60_000);

afterEach(() => { vi.unstubAllGlobals(); });

it("binds the installed SDK to the selected user, installation and scopes", async () => {
  const request = vi.fn<typeof fetch>(async () => Response.json(result));
  vi.stubGlobal("fetch", request);
  const credentials = bindConnectAccount(config);
  expect(await credentials.read.resolve("API", subject, signal)).toEqual(result.token);
  const [url, init] = request.mock.calls[0]!;
  expect(new URL(String(url)).pathname).toBe("/v1/connect/token/issues%2Fsite");
  expect(JSON.parse(String(init?.body))).toMatchObject({
    subject: { type: "user", id: "member" }, scopes: ["read"], installationId: "install",
  });
  expect(new Headers(init?.headers).get("x-test")).toBe("fixture");
});

it("uses the application identity and renews expiring tokens only once", async () => {
  const request = vi.fn<typeof fetch>(async () => Response.json(result))
    .mockResolvedValueOnce(Response.json({ ...result, expiresAt: 1 }));
  vi.stubGlobal("fetch", request);
  const { userId: _user, ...application } = config;
  const owner = { tenant: subject.tenant, application: subject.application };
  const credentials = bindConnectAccount({ ...application, mode: "application", subject: owner });
  expect(await credentials.write.resolve("API", owner, signal)).toMatchObject({ account: "team", generation: "1" });
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(request.mock.calls[0]![1]?.body)).subject).toEqual({ type: "app" });
});

it("withholds credentials from another external account, installation or connector", async () => {
  expect(() => bindConnectAccount({ ...config, installation: "*" })).toThrow();
  expect(() => bindConnectAccount({ ...config, scopes: ["*"] })).toThrow();
  for (const mismatch of [{ externalSubject: "other" }, { installationId: "other" }, { connector: { uid: "a/b" } }]) {
    const request = vi.fn<typeof fetch>(async () => Response.json({ ...result, ...mismatch }));
    vi.stubGlobal("fetch", request);
    expect(await bindConnectAccount(config).read.resolve("API", subject, signal)).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
  }
});

it("uses the installed delivery verifier to refuse unsigned callbacks without network requests", async () => {
  const transport = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", transport);
  const url = "https://desk.example.org/events";
  const verify = connectEvents({ url, projectId: "prj_desk", ownerId: "team_desk", environment: "production" });
  const input = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  expect(await verify(input)).toBeUndefined();
  expect(transport).not.toHaveBeenCalled();
});

const watch = {
  account: config, projectId: "prj_desk", environment: "production", source: "connector", topic: "updated",
  url: "https://desk.example.org/events", filter: { project: "north" }, requestKey: "create-1", ttlMs: 180_000,
  authorize: async () => true,
};
const subscription = {
  id: "sub-1", projectId: "prj_desk", environment: "production", connectorId: "connector", name: "updated",
  destination: { path: "/events" }, subject: { type: "user", id: "member" },
};

it("creates, inspects and stops only the approved managed watch through the SDK", async () => {
  const request = vi.fn<typeof fetch>(async url => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/unsubscribe")) return Response.json({ ...subscription, status: "stopped", cleanupStatus: "pending" });
    return Response.json({ ...subscription, status: path.endsWith("/get") ? "active" : "pending" });
  });
  vi.stubGlobal("fetch", request);
  const api = bindConnectSubscription(watch);
  expect(await api.start(signal)).toEqual({ subscription: "sub-1", state: "pending" });
  await bindConnectSubscription(watch).start(signal);
  const approved = await api.inspect("sub-1", signal);
  expect(approved).toEqual({ subscription: "sub-1", state: "active" });
  const local = bindRegistration({
    owner: config, source: watch.source, topic: watch.topic, subscription: subscription.id,
    binding: "issues-v1", consumer: "reader", expiresAt: watch.ttlMs, now: () => 10,
    authorize: watch.authorize, records: registrationRecords().records,
  });
  expect(await local.activate(approved)).toEqual({ state: "active" });
  expect(await local.stop()).toEqual({ state: "stopped" });
  expect(await api.stop("sub-1", signal)).toEqual({ subscription: "sub-1", state: "stopped", cleanup: "pending" });
  expect(await local.activate(approved)).toEqual({ state: "stopped" });
  const calls = request.mock.calls.map(([, options]) => JSON.parse(String(options?.body)));
  expect(calls[0]).toMatchObject({
    name: "updated", tokenParams: { subject: subscription.subject, installationId: "install", scopes: ["read"] },
    ttlMs: 180_000, destination: { path: "/events" }, arguments: { project: "north" },
  });
  expect(calls[0].idempotencyKey).toMatch(/^[a-f0-9]{64}$/);
  expect(calls[1].idempotencyKey).toEqual(calls[0].idempotencyKey);
  expect(calls).toHaveLength(5);
  for (const call of calls.slice(2)) expect(call).toMatchObject({ expectedSubject: subscription.subject, id: "sub-1" });
});

it("checks host permission and the saved ownership before stopping a watch", async () => {
  const request = vi.fn<typeof fetch>(async () => Response.json({
    ...subscription, status: "active", subject: { type: "user", id: "guest" },
  }));
  vi.stubGlobal("fetch", request);
  const denied = bindConnectSubscription({ ...watch, authorize: async () => false });
  await expect(denied.start(signal)).rejects.toThrow("unavailable");
  expect(request).not.toHaveBeenCalled();
  await expect(bindConnectSubscription(watch).stop("sub-1", signal)).rejects.toThrow("unavailable");
  expect(request).toHaveBeenCalledTimes(1);
  expect(new URL(String(request.mock.calls[0]![0])).pathname).toMatch(/\/get$/);
});
