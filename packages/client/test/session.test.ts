/**
 * @ever-zero/client · U3 (Phase B) — durable sessions referenced by id.
 *
 * Feature: 040-client-sdk (T009, mapped: tasks.md `session({ id })` → contract `session({ resume })`).
 * Asserts client.session() returns a EverSession with a stable id, and session({ resume: id }) with
 * the same id addresses the SAME conversation (it does not fork a new one). The SDK holds no session
 * state beyond the id — the deployment owns it (FR-011/FR-012). Unknown/forbidden-session handling is
 * TODO(Q2); intra-session concurrency is TODO(Q6) — both deferred to a later durability decision.
 *
 * Creds-free / offline-deterministic: drives the in-process transport over the fake deployment.
 */

import { describe, it, expect } from "vitest";
import { createEverClient } from "@ever-zero/client";
import { createFakeDeployment, createInProcessTransport } from "./fakes/fake-deployment.js";

function makeClient() {
  return createEverClient({
    baseUrl: "http://localhost:3000",
    transport: createInProcessTransport(createFakeDeployment()),
  });
}

describe("client.session() — durable handle with a stable id (FR-011)", () => {
  it("opens a session with a stable string id", async () => {
    const client = makeClient();
    const session = await client.session();
    expect(session.id).toBeTypeOf("string");
    expect(session.id.length).toBeGreaterThan(0);
  });

  it("exposes the turn surface (send / stream / close)", async () => {
    const client = makeClient();
    const session = await client.session();
    expect(session.send).toBeTypeOf("function");
    expect(session.stream).toBeTypeOf("function");
    expect(session.close).toBeTypeOf("function");
  });

  it("close() resolves without throwing (releases the client-side handle only)", async () => {
    const client = makeClient();
    const session = await client.session();
    await expect(session.close()).resolves.toBeUndefined();
  });
});

describe("client.session({ resume }) — addresses the SAME conversation (FR-012)", () => {
  it("resuming by id references the same conversation, never a new one", async () => {
    const client = makeClient();
    const first = await client.session();
    const resumed = await client.session({ resume: first.id });
    expect(resumed.id).toBe(first.id);
    // resuming twice never forks a fresh conversation
    const again = await client.session({ resume: first.id });
    expect(again.id).toBe(first.id);
  });

  it("two freshly-opened sessions have distinct ids", async () => {
    const client = makeClient();
    const a = await client.session();
    const b = await client.session();
    expect(a.id).not.toBe(b.id);
  });
});
