/**
 * @ever-zero/deploy-cloudflare — contract tests over the framework-owned revalidation RECEIVER (CR-4, 031
 * FR-007/011/013).
 *
 * Drives the REAL pure handler + the mounted Worker receiver (no network, no real KV):
 *   - `handleRevalidateRequest` returns the 401/400/200 contract over the three cases (IDENTICAL to
 *     the node/vercel receiver — the same framework decision);
 *   - `createCloudflareRevalidateReceiver` resolves the bypass token BY NAME and, on a 200,
 *     invalidates the EXACT `data:<key>` + `route:<path>` keys in place via the resolved transport;
 *   - `routeRevalidateRequest` adapts a Worker `Request` and 404s a non-matching method/path;
 *   - a wrong/absent token is a 401 with NO purge; an empty body is a 400 with NO purge.
 */

import { describe, expect, it, vi } from "vitest";

import {
  handleRevalidateRequest,
  createCloudflareRevalidateReceiver,
  routeRevalidateRequest,
  keysForAction,
  REVALIDATE_TOKEN_HEADER,
} from "./revalidate-receiver.js";
import { CLOUDFLARE_WATCH_SECRETS, CLOUDFLARE_REVALIDATE_ROUTE } from "./watch-edge.js";
import type { RevalidateAction, WatchEdge } from "./watch-contract.js";

const TOKEN = "bypass-secret-xyz";

const preciseAction: RevalidateAction = {
  kind: "revalidate",
  tags: ["data:content/about.md"],
  paths: ["/about"],
  dataVersion: "9f2ac1",
};

function bytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

// --- the PURE 401/400/200 handler (same framework decision as node/vercel) ----------

describe("CF handleRevalidateRequest — framework-owned 401/400/200 (CR-3/CR-4, FR-013/FR-007)", () => {
  it("401 when the token is absent/wrong (only an authenticated push may purge — FR-013)", () => {
    expect(handleRevalidateRequest({}, bytes(preciseAction), { expectedToken: TOKEN }).status).toBe(401);
    expect(
      handleRevalidateRequest(
        { [REVALIDATE_TOKEN_HEADER]: "nope" },
        bytes(preciseAction),
        { expectedToken: TOKEN },
      ).status,
    ).toBe(401);
  });

  it("400 on an empty/blanket or malformed purge (precise, never blanket — FR-007)", () => {
    const empty: RevalidateAction = { kind: "revalidate", tags: [], paths: [], dataVersion: "x" };
    expect(
      handleRevalidateRequest({ [REVALIDATE_TOKEN_HEADER]: TOKEN }, bytes(empty), { expectedToken: TOKEN })
        .status,
    ).toBe(400);
    expect(
      handleRevalidateRequest(
        { [REVALIDATE_TOKEN_HEADER]: TOKEN },
        new TextEncoder().encode("bad{{"),
        { expectedToken: TOKEN },
      ).status,
    ).toBe(400);
  });

  it("200 { revalidated: true, count } on an authenticated precise purge", () => {
    const d = handleRevalidateRequest({ [REVALIDATE_TOKEN_HEADER]: TOKEN }, bytes(preciseAction), {
      expectedToken: TOKEN,
    });
    expect(d.status).toBe(200);
    expect(d.body).toEqual({ revalidated: true, count: 2 });
    expect(d.action).toEqual(preciseAction);
  });

  it("keysForAction maps tags + route paths to the exact KV keys (edge parity)", () => {
    expect(keysForAction(preciseAction)).toEqual(["data:content/about.md", "route:/about"]);
  });
});

// --- the mounted Worker receiver (resolves token BY NAME, purges KV in place) --------

describe("createCloudflareRevalidateReceiver — purges KV in place on 200 (CR-4, FR-011, §15.3 c)", () => {
  function fakeEdge(): Pick<WatchEdge, "invalidateKeys"> & { calls: Array<readonly string[]> } {
    const calls: Array<readonly string[]> = [];
    return {
      calls,
      async invalidateKeys(keys) {
        calls.push(keys);
      },
    };
  }

  it("resolves the bypass token BY NAME and invalidates the exact KV keys on a precise request", async () => {
    const edge = fakeEdge();
    const resolve = vi.fn(async (_name: string) => TOKEN);
    const receiver = createCloudflareRevalidateReceiver({
      edge,
      secrets: { resolve },
      bypassTokenRef: CLOUDFLARE_WATCH_SECRETS.bypassTokenRef,
    });

    const res = await receiver.handle({ [REVALIDATE_TOKEN_HEADER]: TOKEN }, bytes(preciseAction));

    expect(resolve).toHaveBeenCalledWith(CLOUDFLARE_WATCH_SECRETS.bypassTokenRef);
    expect(res.status).toBe(200);
    expect(edge.calls).toEqual([["data:content/about.md", "route:/about"]]);
  });

  it("a wrong token is a 401 and purges NOTHING; an empty body is a 400 and purges NOTHING", async () => {
    const edge = fakeEdge();
    const receiver = createCloudflareRevalidateReceiver({
      edge,
      secrets: { resolve: async () => TOKEN },
      bypassTokenRef: CLOUDFLARE_WATCH_SECRETS.bypassTokenRef,
    });
    expect((await receiver.handle({ [REVALIDATE_TOKEN_HEADER]: "wrong" }, bytes(preciseAction))).status).toBe(
      401,
    );
    const empty: RevalidateAction = { kind: "revalidate", tags: [], paths: [], dataVersion: "x" };
    expect((await receiver.handle({ [REVALIDATE_TOKEN_HEADER]: TOKEN }, bytes(empty))).status).toBe(400);
    expect(edge.calls).toEqual([]);
  });

  it("fails CLOSED (401) when the secret store throws", async () => {
    const edge = fakeEdge();
    const receiver = createCloudflareRevalidateReceiver({
      edge,
      secrets: {
        resolve: async () => {
          throw new Error("no store");
        },
      },
      bypassTokenRef: CLOUDFLARE_WATCH_SECRETS.bypassTokenRef,
    });
    expect((await receiver.handle({ [REVALIDATE_TOKEN_HEADER]: TOKEN }, bytes(preciseAction))).status).toBe(
      401,
    );
    expect(edge.calls).toEqual([]);
  });
});

// --- routeRevalidateRequest — the Worker fetch route branch -------------------------

describe("routeRevalidateRequest — Worker fetch adapter (web-standard Request → Response)", () => {
  function fakeRequest(method: string, path: string, token: string | undefined, body: unknown) {
    return {
      method,
      url: `https://app.example.com${path}`,
      headers: { get: (n: string) => (n.toLowerCase() === REVALIDATE_TOKEN_HEADER && token ? token : null) },
      text: async () => JSON.stringify(body),
    };
  }
  function fakeReceiver(): { calls: number } & Parameters<typeof routeRevalidateRequest>[1] {
    let calls = 0;
    return {
      get calls() {
        return calls;
      },
      async handle() {
        calls++;
        return { status: 200 as const, body: { revalidated: true as const, count: 2 } };
      },
    };
  }

  it("routes POST /__ever/revalidate to the receiver and returns the contract response", async () => {
    const receiver = fakeReceiver();
    const out = await routeRevalidateRequest(
      fakeRequest("POST", CLOUDFLARE_REVALIDATE_ROUTE, TOKEN, preciseAction),
      receiver,
      CLOUDFLARE_REVALIDATE_ROUTE,
    );
    expect(out).toEqual({ status: 200, body: JSON.stringify({ revalidated: true, count: 2 }) });
    expect(receiver.calls).toBe(1);
  });

  it("returns undefined (Worker keeps serving the app) for a non-matching method/path", async () => {
    const receiver = fakeReceiver();
    expect(
      await routeRevalidateRequest(fakeRequest("GET", CLOUDFLARE_REVALIDATE_ROUTE, TOKEN, {}), receiver),
    ).toBeUndefined();
    expect(
      await routeRevalidateRequest(fakeRequest("POST", "/some/other/path", TOKEN, {}), receiver),
    ).toBeUndefined();
    expect(receiver.calls).toBe(0);
  });
});
