/**
 * @ever-zero/client · U3 (Phase B) — streaming turns as ordered core Deltas (P5/P6).
 *
 * Feature: 040-client-sdk (T011, mapped: tasks.md `session.stream({ intent })` / `StreamEvent` →
 * contract `client.stream(resource)` / `session.stream(input)` yielding core `Delta`). Asserts:
 *  - the stream yields ordered Deltas and TERMINATES in EXACTLY one terminal `final` whose Output is
 *    equivalent in kind to fetch(...) for the same input (FR-006);
 *  - an AbortSignal abort terminates DISTINCTLY (a EverClientError code 'aborted') and NEVER yields a
 *    `final` the caller could mistake for completion (FR-009/FR-015).
 * Mid-turn resume via TurnOptions.startIndex is TODO(Q3) — durability is a deployment property.
 *
 * Creds-free / offline-deterministic: in-process transport over the fake deployment.
 */

import { describe, it, expect } from "vitest";
import { createEverClient } from "@ever-zero/client";
import type { ResourceRef, EverClientError } from "@ever-zero/client";
import { isDelta, isFinal, isOutputPayload } from "@ever-zero/core";
import { createFakeDeployment, createInProcessTransport } from "./fakes/fake-deployment.js";

const CAREERS: ResourceRef = { path: "/careers" };

function makeClient() {
  return createEverClient({
    baseUrl: "http://localhost:3000",
    transport: createInProcessTransport(createFakeDeployment()),
  });
}

describe("client.stream — ordered Deltas ending in exactly one final (FR-006)", () => {
  it("yields one-or-more deltas and exactly one terminal final (the last event)", async () => {
    const client = makeClient();
    const deltas = [];
    for await (const delta of client.stream(CAREERS, { audience: "json" })) {
      expect(isDelta(delta)).toBe(true);
      deltas.push(delta);
    }
    const finals = deltas.filter((d) => isFinal(d));
    expect(deltas.length).toBeGreaterThan(1);
    expect(finals.length).toBe(1);
    expect(isFinal(deltas[deltas.length - 1]!)).toBe(true);
  });

  it("the terminal final carries an Output equivalent in kind to fetch() for the same intent", async () => {
    const client = makeClient();
    let finalOutput: unknown;
    for await (const delta of client.stream(CAREERS, { audience: "json" })) {
      if (isFinal(delta)) finalOutput = delta.output;
    }
    expect(isOutputPayload(finalOutput)).toBe(true);

    const oneShot = await client.fetch(CAREERS, { audience: "json" });
    // Both surface the same structured Output kind (a plan + schema).
    expect(isOutputPayload(oneShot.data)).toBe(true);
  });
});

describe("client.stream — abort terminates distinctly, never a fabricated final (FR-009/FR-015)", () => {
  it("an already-aborted signal terminates with code 'aborted' and yields no final", async () => {
    const client = makeClient();
    const controller = new AbortController();
    controller.abort();

    let sawFinal = false;
    let caught: EverClientError | undefined;
    try {
      for await (const delta of client.stream(CAREERS, {
        audience: "json",
        signal: controller.signal,
      })) {
        if (isFinal(delta)) sawFinal = true;
      }
    } catch (err) {
      caught = err as EverClientError;
    }
    expect(sawFinal).toBe(false);
    expect(caught).toBeDefined();
    expect(caught?.code).toBe("aborted");
  });
});

describe("session.stream — same streaming contract over a durable session", () => {
  it("yields ordered deltas ending in exactly one final", async () => {
    const client = makeClient();
    const session = await client.session();
    const deltas = [];
    for await (const delta of session.stream("hello", { audience: "json" })) {
      deltas.push(delta);
    }
    expect(deltas.filter((d) => isFinal(d)).length).toBe(1);
    expect(isFinal(deltas[deltas.length - 1]!)).toBe(true);
  });
});
