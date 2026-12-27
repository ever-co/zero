/**
 * @ever-zero/deploy-node — REAL HTTP tests for the OPT-IN revalidation RECEIVER SERVER (CR-4, §15.3 d).
 *
 * `revalidate-receiver.test.ts` already drives the PURE 401/400/200 decision + the mounted receiver
 * object. What was UNCOVERED is the actual `node:http` SERVER that mounts it — `serve.ts`'s
 * `startRevalidateReceiverServer`, its request router (`handleReceiverRequest`), and the body reader
 * (`readBody`). These tests start the GENUINE server on a real loopback port and drive it through
 * REAL `fetch` requests so the full transport leg is exercised end-to-end (no mock of the server):
 *
 *   - a precise authenticated POST → 200 { revalidated: true } AND the resolved transport edge's
 *     `invalidateKeys` is called with the EXACT in-place cache keys (the side effect lands);
 *   - a wrong/absent token → 401 and NOTHING invalidated;
 *   - an empty (blanket) purge → 400 and NOTHING invalidated;
 *   - any non-POST method, or a POST to any other path, → 404 { error: "not-found" } (route guard);
 *   - a transport edge that THROWS inside `invalidateKeys` → 500 { error: "internal" } (fail-closed,
 *     never leaks a stack) — the catch-all in `handleReceiverRequest`;
 *   - the server binds an explicit port when asked, and a free OS port otherwise; `close()` is
 *     idempotent and truly stops the listener.
 *
 * CREDS-FREE: binding a loopback port + a fake in-memory edge/secret resolver reaches no production DB
 * and no network egress beyond local loopback (Principle 4).
 */

import { afterEach, describe, expect, it } from "vitest";

import { startRevalidateReceiverServer, type RevalidateReceiverServerHandle } from "./serve.js";
import { REVALIDATE_TOKEN_HEADER } from "./revalidate-receiver.js";
import { NODE_REVALIDATE_ROUTE } from "./watch-edge.js";
import type { WatchEdge, RevalidateAction } from "./watch-contract.js";

const TOKEN = "receiver-bypass-secret-42";

const precise: RevalidateAction = {
  kind: "revalidate",
  tags: ["data:content/about.md"],
  paths: ["/about"],
  dataVersion: "9f2ac1",
};

/** A real in-memory transport edge recording every `invalidateKeys` call (optionally throwing). */
function fakeEdge(opts: { throwOnInvalidate?: boolean } = {}): Pick<WatchEdge, "invalidateKeys"> & {
  calls: Array<readonly string[]>;
} {
  const calls: Array<readonly string[]> = [];
  return {
    calls,
    async invalidateKeys(keys) {
      calls.push(keys);
      if (opts.throwOnInvalidate) throw new Error("transport blew up");
    },
  };
}

/** A real (creds-free) secret resolver that hands back the expected bypass token by name. */
const okSecrets = { resolve: async (_name: string) => TOKEN };

async function postJson(
  url: string,
  body: unknown,
  token: string | undefined,
): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== undefined) headers[REVALIDATE_TOKEN_HEADER] = token;
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
}

describe("startRevalidateReceiverServer — a REAL node:http receiver mounting the framework decision", () => {
  let handle: RevalidateReceiverServerHandle | undefined;

  afterEach(async () => {
    if (handle) await handle.close();
    handle = undefined;
  });

  it("200 + invalidates the EXACT in-place keys on a precise authenticated POST (CR-4, FR-011)", async () => {
    const edge = fakeEdge();
    handle = await startRevalidateReceiverServer({
      edge,
      secrets: okSecrets,
      bypassTokenRef: "EVER_REVALIDATE_TOKEN",
      cacheDriver: "fs",
    });

    // The handle reports a REAL bound loopback URL + the mounted route.
    expect(handle.host).toBe("127.0.0.1");
    expect(handle.port).toBeGreaterThan(0);
    expect(handle.url).toBe(`http://127.0.0.1:${handle.port}`);
    expect(handle.routeUrl).toBe(`${handle.url}${NODE_REVALIDATE_ROUTE}`);

    const { status, json } = await postJson(handle.routeUrl, precise, TOKEN);
    expect(status).toBe(200);
    expect(json).toMatchObject({ revalidated: true });
    // The receiver purged the precise data tag + route key IN PLACE (no build, no redeploy).
    expect(edge.calls).toEqual([["data:content/about.md", "route:/about"]]);
    // The bypass token is never echoed back in any response (FR-013/FR-014).
    expect(JSON.stringify(json)).not.toContain(TOKEN);
  });

  it("401 (and purges NOTHING) when the bypass token is absent", async () => {
    const edge = fakeEdge();
    handle = await startRevalidateReceiverServer({
      edge,
      secrets: okSecrets,
      bypassTokenRef: "EVER_REVALIDATE_TOKEN",
      cacheDriver: "fs",
    });
    const { status, json } = await postJson(handle.routeUrl, precise, undefined);
    expect(status).toBe(401);
    expect(json).toEqual({ error: "unauthorized" });
    expect(edge.calls).toEqual([]);
  });

  it("401 when the token is present but wrong", async () => {
    const edge = fakeEdge();
    handle = await startRevalidateReceiverServer({
      edge,
      secrets: okSecrets,
      bypassTokenRef: "EVER_REVALIDATE_TOKEN",
      cacheDriver: "redis",
    });
    const { status } = await postJson(handle.routeUrl, precise, "not-the-token");
    expect(status).toBe(401);
    expect(edge.calls).toEqual([]);
  });

  it("400 on an empty (blanket) purge — a content edit must be precise (FR-007)", async () => {
    const edge = fakeEdge();
    handle = await startRevalidateReceiverServer({
      edge,
      secrets: okSecrets,
      bypassTokenRef: "EVER_REVALIDATE_TOKEN",
      cacheDriver: "fs",
    });
    const { status, json } = await postJson(
      handle.routeUrl,
      { kind: "revalidate", tags: [], paths: [], dataVersion: "x" },
      TOKEN,
    );
    expect(status).toBe(400);
    expect(json).toEqual({ error: "empty-revalidate" });
    expect(edge.calls).toEqual([]);
  });

  it("404 on a non-POST method (the route only accepts the watch edge's POST)", async () => {
    const edge = fakeEdge();
    handle = await startRevalidateReceiverServer({
      edge,
      secrets: okSecrets,
      bypassTokenRef: "EVER_REVALIDATE_TOKEN",
      cacheDriver: "fs",
    });
    const res = await fetch(handle.routeUrl, {
      method: "GET",
      headers: { [REVALIDATE_TOKEN_HEADER]: TOKEN },
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not-found" });
    expect(edge.calls).toEqual([]);
  });

  it("404 on a POST to any other path (only the mounted route is handled; query string ignored)", async () => {
    const edge = fakeEdge();
    handle = await startRevalidateReceiverServer({
      edge,
      secrets: okSecrets,
      bypassTokenRef: "EVER_REVALIDATE_TOKEN",
      cacheDriver: "fs",
    });
    // A different path 404s …
    const other = await postJson(`${handle.url}/not-the-route`, precise, TOKEN);
    expect(other.status).toBe(404);
    expect(other.json).toEqual({ error: "not-found" });
    // … and the real route still works WITH a query string (the router strips `?…` before matching).
    const ok = await postJson(`${handle.routeUrl}?from=watch`, precise, TOKEN);
    expect(ok.status).toBe(200);
    expect(edge.calls).toEqual([["data:content/about.md", "route:/about"]]);
  });

  it("500 { error: internal } (fail-closed, no stack leak) when the transport edge THROWS", async () => {
    const edge = fakeEdge({ throwOnInvalidate: true });
    handle = await startRevalidateReceiverServer({
      edge,
      secrets: okSecrets,
      bypassTokenRef: "EVER_REVALIDATE_TOKEN",
      cacheDriver: "fs",
    });
    // An authenticated precise POST reaches invalidateKeys, which throws — the router catch-all 500s.
    const { status, json } = await postJson(handle.routeUrl, precise, TOKEN);
    expect(status).toBe(500);
    expect(json).toEqual({ error: "internal" });
    // The edge WAS reached (the throw happened inside invalidateKeys), proving the 500 is the transport
    // fault path, not a routing miss.
    expect(edge.calls).toEqual([["data:content/about.md", "route:/about"]]);
  });

  it("binds an explicit port when asked, and a custom mounted route", async () => {
    const edge = fakeEdge();
    // Discover a free port via the server itself first, then re-bind a fresh server to the same number.
    const probe = await startRevalidateReceiverServer({
      edge,
      secrets: okSecrets,
      bypassTokenRef: "EVER_REVALIDATE_TOKEN",
      cacheDriver: "fs",
    });
    const wantPort = probe.port;
    await probe.close();

    handle = await startRevalidateReceiverServer({
      edge,
      secrets: okSecrets,
      bypassTokenRef: "EVER_REVALIDATE_TOKEN",
      cacheDriver: "fs",
      port: wantPort,
      route: "/__ever/purge",
    });
    expect(handle.port).toBe(wantPort);
    expect(handle.routeUrl).toBe(`http://127.0.0.1:${wantPort}/__ever/purge`);

    // The custom route is the one that 200s; the default route now 404s on this server.
    const onCustom = await postJson(handle.routeUrl, precise, TOKEN);
    expect(onCustom.status).toBe(200);
    const onDefault = await postJson(`${handle.url}${NODE_REVALIDATE_ROUTE}`, precise, TOKEN);
    expect(onDefault.status).toBe(404);
  });

  it("close() is idempotent and truly stops the listener", async () => {
    const edge = fakeEdge();
    const h = await startRevalidateReceiverServer({
      edge,
      secrets: okSecrets,
      bypassTokenRef: "EVER_REVALIDATE_TOKEN",
      cacheDriver: "fs",
    });
    const url = h.routeUrl;
    await h.close();
    // A second close must not throw (idempotent).
    await expect(h.close()).resolves.toBeUndefined();
    // The port is no longer served.
    await expect(postJson(url, precise, TOKEN)).rejects.toBeDefined();
    // handle stays undefined so afterEach does not double-close.
  });
});
