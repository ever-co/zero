/**
 * @ever-zero/client · U6 (Phase E — polish) — secret-hygiene regression guard (T034).
 *
 * Feature: 040-client-sdk (FR-002, NFR-005, P9). Role: a standing regression guard that a RESOLVED
 * credential VALUE never escapes the closure that attaches it to a request. Specifically, after the
 * secret name resolves to a real value in the environment, that value MUST NOT appear:
 *   (1) anywhere reachable from the public client config / client object graph;
 *   (2) in any `EverResponse` returned by `fetch` / `session.send` (any audience);
 *   (3) in any `EverClientError` surfaced on a failure path (e.g. a guarded 401 resource);
 *   (4) in anything the SDK writes to the console (log / info / warn / error / debug).
 *
 * VENDORED CONTRACT authoritative (docs/specs/040-client-sdk/contracts/client-sdk.ts). The credential
 *   is referenced BY NAME via `authTokenRef`; the resolved value lives only in the auth closure.
 *
 * Creds-free / offline: the "secret" is a process.env entry set + cleared inside the test (never a
 * live secret); all I/O is the in-process transport over the deterministic fake deployment (P8).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEverClient } from "@ever-zero/client";
import type { EverClientError, EverResponse } from "@ever-zero/client";
import { createFakeDeployment, createInProcessTransport } from "./fakes/fake-deployment.js";

const SECRET_NAME = "EVER_HYGIENE_TOKEN";
// A distinctive value so any leak is unambiguous; deterministic (no randomness).
const SECRET_VALUE = "sk-live-hygiene-0123456789abcdef-do-not-leak";

/** Deep-scan every enumerable string reachable from `root`; true if any contains `needle`. */
function graphContains(root: unknown, needle: string): boolean {
  const seen = new Set<unknown>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node === "string") {
      if (node.includes(needle)) return true;
      continue;
    }
    if (node === null || typeof node !== "object") continue;
    if (seen.has(node)) continue;
    seen.add(node);
    for (const value of Object.values(node as Record<string, unknown>)) stack.push(value);
  }
  return false;
}

beforeEach(() => {
  process.env[SECRET_NAME] = SECRET_VALUE;
});

afterEach(() => {
  delete process.env[SECRET_NAME];
  vi.restoreAllMocks();
});

function makeClient() {
  return createEverClient({
    baseUrl: "http://localhost:3000",
    authTokenRef: SECRET_NAME,
    transport: createInProcessTransport(createFakeDeployment()),
  });
}

describe("secret hygiene — resolved value never escapes the auth closure (FR-002, NFR-005, P9)", () => {
  it("does not appear anywhere reachable from the client config / object graph", () => {
    const client = makeClient();
    expect(graphContains(client, SECRET_VALUE)).toBe(false);
  });

  it("does not appear in a successful EverResponse for any audience", async () => {
    const client = makeClient();
    const audiences = ["html", "markdown", "json", "mcp"] as const;
    for (const audience of audiences) {
      const res: EverResponse = await client.fetch({ path: "/careers" }, { audience });
      expect(graphContains(res, SECRET_VALUE)).toBe(false);
    }
  });

  it("does not appear in a EverResponse returned from a durable session turn", async () => {
    const client = makeClient();
    const session = await client.session();
    const res = await session.send("show me remote roles", { audience: "json" });
    expect(graphContains(res, SECRET_VALUE)).toBe(false);
  });

  it("does not appear in a EverClientError surfaced on a failure path (guarded 401 / 404)", async () => {
    const client = makeClient();
    // The fake guards /secret (401) and 404s an unknown path — both surface a typed EverClientError.
    for (const path of ["/secret", "/does-not-exist"]) {
      let caught: EverClientError | undefined;
      try {
        await client.fetch({ path }, { audience: "json" });
      } catch (err) {
        caught = err as EverClientError;
      }
      expect(caught).toBeDefined();
      expect(graphContains(caught, SECRET_VALUE)).toBe(false);
    }
  });

  it("never writes the resolved secret to the console across fetch / session / error paths", async () => {
    const spies = {
      log: vi.spyOn(console, "log").mockImplementation(() => {}),
      info: vi.spyOn(console, "info").mockImplementation(() => {}),
      warn: vi.spyOn(console, "warn").mockImplementation(() => {}),
      error: vi.spyOn(console, "error").mockImplementation(() => {}),
      debug: vi.spyOn(console, "debug").mockImplementation(() => {}),
    };

    const client = makeClient();
    await client.fetch({ path: "/careers" }, { audience: "json" });
    const session = await client.session();
    await session.send("hello", { audience: "markdown" });
    try {
      await client.fetch({ path: "/secret" }, { audience: "json" });
    } catch {
      /* expected typed error */
    }

    for (const spy of Object.values(spies)) {
      for (const call of spy.mock.calls) {
        expect(graphContains(call, SECRET_VALUE)).toBe(false);
      }
    }
  });
});
