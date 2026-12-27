/**
 * @ever-zero/deploy-node — contract tests over the framework-owned revalidation RECEIVER (CR-4, 031
 * FR-007/011/013).
 *
 * Drives the REAL pure handler + the mounted receiver (no network, no real Redis/disk):
 *   - `handleRevalidateRequest` returns the 401/400/200 contract over the three cases;
 *   - `createNodeRevalidateReceiver` resolves the bypass token BY NAME and, on a 200, invalidates the
 *     EXACT `data:<key>` + `route:<path>` keys in place via the resolved transport edge;
 *   - a wrong/absent token is a 401 with NO purge; an empty body is a 400 with NO purge;
 *   - the receiver never throws for a bad token/body and never echoes the token (FR-013/FR-014).
 */

import { describe, expect, it, vi } from "vitest";

import {
  handleRevalidateRequest,
  createNodeRevalidateReceiver,
  keysForAction,
  REVALIDATE_TOKEN_HEADER,
} from "./revalidate-receiver.js";
import { NODE_WATCH_SECRETS } from "./watch-edge.js";
import type { RevalidateAction, WatchEdge } from "./watch-contract.js";

const TOKEN = "bypass-secret-xyz";

/** A precise content revalidate (the shape the shared decision produces for a content push). */
const preciseAction: RevalidateAction = {
  kind: "revalidate",
  tags: ["data:content/about.md"],
  paths: ["/about"],
  dataVersion: "9f2ac1",
};

function bytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

// --- the PURE 401/400/200 handler --------------------------------------------------

describe("handleRevalidateRequest — framework-owned 401/400/200 (CR-3/CR-4, FR-013/FR-007)", () => {
  it("401 when the token header is absent (only an authenticated push may purge — FR-013)", () => {
    const d = handleRevalidateRequest({}, bytes(preciseAction), { expectedToken: TOKEN });
    expect(d.status).toBe(401);
    expect(d.body).toEqual({ error: "unauthorized" });
    expect(d.action).toBeUndefined();
  });

  it("401 when the token header is present but wrong", () => {
    const d = handleRevalidateRequest(
      { [REVALIDATE_TOKEN_HEADER]: "not-the-token" },
      bytes(preciseAction),
      { expectedToken: TOKEN },
    );
    expect(d.status).toBe(401);
  });

  it("401 (fail-closed) when the expected token is itself empty (misconfiguration)", () => {
    const d = handleRevalidateRequest(
      { [REVALIDATE_TOKEN_HEADER]: "" },
      bytes(preciseAction),
      { expectedToken: "" },
    );
    expect(d.status).toBe(401);
  });

  it("400 on an empty (blanket) purge — a content edit must be precise (FR-007)", () => {
    const empty: RevalidateAction = { kind: "revalidate", tags: [], paths: [], dataVersion: "x" };
    const d = handleRevalidateRequest(
      { [REVALIDATE_TOKEN_HEADER]: TOKEN },
      bytes(empty),
      { expectedToken: TOKEN },
    );
    expect(d.status).toBe(400);
    expect(d.body).toEqual({ error: "empty-revalidate" });
  });

  it("400 on a malformed body (never throws — defensive, NFR-007)", () => {
    const d = handleRevalidateRequest(
      { [REVALIDATE_TOKEN_HEADER]: TOKEN },
      new TextEncoder().encode("not json{{"),
      { expectedToken: TOKEN },
    );
    expect(d.status).toBe(400);
  });

  it("200 { revalidated: true, count } on an authenticated precise purge", () => {
    const d = handleRevalidateRequest(
      { [REVALIDATE_TOKEN_HEADER]: TOKEN },
      bytes(preciseAction),
      { expectedToken: TOKEN },
    );
    expect(d.status).toBe(200);
    expect(d.body).toEqual({ revalidated: true, count: 2 });
    expect(d.action).toEqual(preciseAction);
  });

  it("reads the token header case-insensitively + accepts a pre-parsed body object", () => {
    const d = handleRevalidateRequest(
      { "X-Ever-Revalidate-Token": TOKEN },
      preciseAction, // already-parsed object (not bytes)
      { expectedToken: TOKEN },
    );
    expect(d.status).toBe(200);
  });

  it("keysForAction maps tags + route paths to the exact in-place cache keys (edge parity)", () => {
    expect(keysForAction(preciseAction)).toEqual(["data:content/about.md", "route:/about"]);
  });
});

// --- the mounted receiver (resolves token BY NAME, invalidates in place) ------------

describe("createNodeRevalidateReceiver — applies the precise keys in place on 200 (CR-4, FR-011)", () => {
  function fakeEdge(): Pick<WatchEdge, "invalidateKeys"> & { calls: Array<readonly string[]> } {
    const calls: Array<readonly string[]> = [];
    return {
      calls,
      async invalidateKeys(keys) {
        calls.push(keys);
      },
    };
  }

  it("resolves the bypass token BY NAME and invalidates the exact keys on a precise request", async () => {
    const edge = fakeEdge();
    const resolve = vi.fn(async (_name: string) => TOKEN);
    const receiver = createNodeRevalidateReceiver({
      edge,
      secrets: { resolve },
      bypassTokenRef: NODE_WATCH_SECRETS.bypassTokenRef,
      cacheDriver: "fs",
    });

    const res = await receiver.handle({ [REVALIDATE_TOKEN_HEADER]: TOKEN }, bytes(preciseAction));

    // The token was resolved BY NAME (Principle 9), never read from the request/ever.yml.
    expect(resolve).toHaveBeenCalledWith(NODE_WATCH_SECRETS.bypassTokenRef);
    expect(res.status).toBe(200);
    // The EXACT data tag + route key were purged in place (no build, no redeploy — NFR-002).
    expect(edge.calls).toEqual([["data:content/about.md", "route:/about"]]);
  });

  it("a wrong token is a 401 and purges NOTHING (FR-013)", async () => {
    const edge = fakeEdge();
    const receiver = createNodeRevalidateReceiver({
      edge,
      secrets: { resolve: async () => TOKEN },
      bypassTokenRef: NODE_WATCH_SECRETS.bypassTokenRef,
      cacheDriver: "fs",
    });
    const res = await receiver.handle({ [REVALIDATE_TOKEN_HEADER]: "wrong" }, bytes(preciseAction));
    expect(res.status).toBe(401);
    expect(edge.calls).toEqual([]); // nothing invalidated
  });

  it("an empty purge is a 400 and purges NOTHING (FR-007)", async () => {
    const edge = fakeEdge();
    const receiver = createNodeRevalidateReceiver({
      edge,
      secrets: { resolve: async () => TOKEN },
      bypassTokenRef: NODE_WATCH_SECRETS.bypassTokenRef,
      cacheDriver: "fs",
    });
    const empty: RevalidateAction = { kind: "revalidate", tags: [], paths: [], dataVersion: "x" };
    const res = await receiver.handle({ [REVALIDATE_TOKEN_HEADER]: TOKEN }, bytes(empty));
    expect(res.status).toBe(400);
    expect(edge.calls).toEqual([]);
  });

  it("a broken secret store fails CLOSED (401), never authenticating a purge", async () => {
    const edge = fakeEdge();
    const receiver = createNodeRevalidateReceiver({
      edge,
      secrets: {
        resolve: async () => {
          throw new Error("no secret store");
        },
      },
      bypassTokenRef: NODE_WATCH_SECRETS.bypassTokenRef,
      cacheDriver: "fs",
    });
    const res = await receiver.handle({ [REVALIDATE_TOKEN_HEADER]: TOKEN }, bytes(preciseAction));
    expect(res.status).toBe(401);
    expect(edge.calls).toEqual([]);
  });

  it("never includes the bypass token in the response body (FR-013/FR-014)", async () => {
    const edge = fakeEdge();
    const receiver = createNodeRevalidateReceiver({
      edge,
      secrets: { resolve: async () => TOKEN },
      bypassTokenRef: NODE_WATCH_SECRETS.bypassTokenRef,
      cacheDriver: "fs",
    });
    const res = await receiver.handle({ [REVALIDATE_TOKEN_HEADER]: TOKEN }, bytes(preciseAction));
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
  });
});
