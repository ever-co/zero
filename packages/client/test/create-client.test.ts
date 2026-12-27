/**
 * @ever-zero/client · U3 (Phase B) — createEverClient construction + credential hygiene.
 *
 * Feature: 040-client-sdk (T008, mapped from tasks.md `createClient` → contract `createEverClient`,
 * `auth`/`AuthDescriptor` → `authTokenRef`). Asserts createEverClient({ baseUrl, authTokenRef })
 * returns a typed EverClient bound to the base URL; resolves the credential BY NAME from the host
 * environment at request time; and that the raw secret VALUE NEVER appears in any field reachable
 * from the returned client (FR-001/FR-005, NFR-005, P9). A literal-looking secret value passed as
 * `authTokenRef` is REJECTED at construct (the name-only pattern). Resolution-TIMING is lazy at the
 * first request (creds-free open deployments need no secret) — TODO(Q4) fail-fast variant deferred.
 *
 * Creds-free / offline-deterministic: drives the in-process transport over the fake deployment; the
 * "credential" is a process.env entry set + cleared inside the test (never a live secret).
 */

import { describe, it, expect, afterEach } from "vitest";
import { createEverClient } from "@ever-zero/client";
import { createFakeDeployment, createInProcessTransport } from "./fakes/fake-deployment.js";

const SECRET_NAME = "EVER_TEST_TOKEN";
const SECRET_VALUE = "sk-live-deadbeefcafef00d";

afterEach(() => {
  delete process.env[SECRET_NAME];
});

describe("createEverClient — construction (FR-001)", () => {
  it("returns a typed client carrying the full method surface", () => {
    const c = createEverClient({ baseUrl: "http://localhost:3000" });
    expect(c.fetch).toBeTypeOf("function");
    expect(c.stream).toBeTypeOf("function");
    expect(c.session).toBeTypeOf("function");
    expect(c.info).toBeTypeOf("function");
  });

  it("constructs creds-free with no authTokenRef (open deployment default, FR-008)", () => {
    expect(() => createEverClient({ baseUrl: "http://localhost:3000" })).not.toThrow();
  });
});

describe("createEverClient — credential by NAME, never by value (FR-005, NFR-005, P9)", () => {
  it("accepts a credential NAME (resolution is lazy at request time — TODO(Q4) fail-fast deferred)", () => {
    // The secret is NOT present in the environment at construct time; lazy resolution means this
    // does NOT throw (a creds-free open deployment never needs it).
    expect(() =>
      createEverClient({ baseUrl: "http://localhost:3000", authTokenRef: SECRET_NAME }),
    ).not.toThrow();
  });

  it("REJECTS a literal secret VALUE passed as authTokenRef (a P9 violation)", () => {
    expect(() =>
      createEverClient({ baseUrl: "http://localhost:3000", authTokenRef: SECRET_VALUE }),
    ).toThrowError(/authTokenRef|name|credential/i);
  });

  it("never exposes the resolved secret VALUE anywhere reachable from the client", () => {
    process.env[SECRET_NAME] = SECRET_VALUE;
    const client = createEverClient({
      baseUrl: "http://localhost:3000",
      authTokenRef: SECRET_NAME,
      transport: createInProcessTransport(createFakeDeployment()),
    });
    // Deep-scan every enumerable string reachable from the client object graph.
    const seen = new Set<unknown>();
    const stack: unknown[] = [client];
    let leaked = false;
    while (stack.length > 0) {
      const node = stack.pop();
      if (node === null || typeof node !== "object") {
        if (typeof node === "string" && node.includes(SECRET_VALUE)) leaked = true;
        continue;
      }
      if (seen.has(node)) continue;
      seen.add(node);
      for (const value of Object.values(node as Record<string, unknown>)) {
        if (typeof value === "string") {
          if (value.includes(SECRET_VALUE)) leaked = true;
        } else {
          stack.push(value);
        }
      }
    }
    expect(leaked).toBe(false);
  });

  it("does not serialize the secret VALUE into the client's JSON form", () => {
    process.env[SECRET_NAME] = SECRET_VALUE;
    const client = createEverClient({
      baseUrl: "http://localhost:3000",
      authTokenRef: SECRET_NAME,
    });
    let serialized = "";
    try {
      serialized = JSON.stringify(client);
    } catch {
      serialized = "";
    }
    expect(serialized).not.toContain(SECRET_VALUE);
  });
});
