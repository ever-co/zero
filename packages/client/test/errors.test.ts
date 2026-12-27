/**
 * @ever-zero/client · U3 (Phase B) — structured deployment errors map to typed EverClientError (P5).
 *
 * Feature: 040-client-sdk (T012, mapped: tasks.md `EverErrorKind` → contract `EverClientError.code`).
 * The SDK NEVER fabricates a success on failure and NEVER swallows the deployment's reason: a
 * structured deployment error surfaces as a EverClientError whose `code` is one of
 * transport|unauthorized|not-found|audience-unsupported|aborted|malformed, carrying the deployment's
 * reported message + status (FR-010/FR-012, NFR-003). A requested audience the deployment does not
 * project surfaces 'audience-unsupported' — no silent degrade. Capability probe via info() is
 * TODO(Q1).
 *
 * Creds-free / offline-deterministic: in-process transport over the fake deployment.
 */

import { describe, it, expect } from "vitest";
import { createEverClient } from "@ever-zero/client";
import type { EverClientError } from "@ever-zero/client";
import { createFakeDeployment, createInProcessTransport } from "./fakes/fake-deployment.js";

function makeClient(audiences?: readonly ("html" | "markdown" | "json" | "mcp")[]) {
  return createEverClient({
    baseUrl: "http://localhost:3000",
    transport: createInProcessTransport(
      createFakeDeployment(audiences ? { audiences } : {}),
    ),
  });
}

async function catchFetch(fn: () => Promise<unknown>): Promise<EverClientError> {
  try {
    await fn();
  } catch (err) {
    return err as EverClientError;
  }
  throw new Error("expected the fetch to reject with a EverClientError");
}

describe("deployment errors → typed EverClientError (FR-010, FR-012, NFR-003)", () => {
  it("maps a 404 to code 'not-found' carrying the deployment reason + status", async () => {
    const client = makeClient();
    const err = await catchFetch(() => client.fetch({ path: "/nope" }, { audience: "json" }));
    expect(err.code).toBe("not-found");
    expect(err.status).toBe(404);
    expect(err.message).toMatch(/no such resource|\/nope/i);
  });

  it("maps a 401 to code 'unauthorized'", async () => {
    const client = makeClient();
    const err = await catchFetch(() => client.fetch({ path: "/secret" }, { audience: "json" }));
    expect(err.code).toBe("unauthorized");
    expect(err.status).toBe(401);
  });

  it("maps a 406 to code 'audience-unsupported' — no silent degrade", async () => {
    const client = makeClient(["json"]);
    const err = await catchFetch(() => client.fetch({ path: "/careers" }, { audience: "html" }));
    expect(err.code).toBe("audience-unsupported");
    expect(err.status).toBe(406);
  });
});

describe("EverClientError shape — never an opaque transport error in place of the reason", () => {
  it("the error is a structured object with code + message (not a bare Error string)", async () => {
    const client = makeClient();
    const err = await catchFetch(() => client.fetch({ path: "/nope" }));
    expect(err.code).toBeTypeOf("string");
    expect(err.message).toBeTypeOf("string");
    expect(err.message.length).toBeGreaterThan(0);
  });
});
