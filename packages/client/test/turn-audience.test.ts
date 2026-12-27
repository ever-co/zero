/**
 * @ever-zero/client · U3 (Phase B) — audience projection over one stable URL (bi-modal, P7/P11).
 *
 * Feature: 040-client-sdk (T010, mapped: tasks.md `session.turn({ intent })` → contract
 * `client.fetch(resource)` / `session.send(input)`; `TurnResult` → `EverResponse`). Asserts:
 *  - fetch(resource) with no audience reports the client/deployment default audience (FR-002/FR-003);
 *  - fetch(resource, { audience: 'json' }) returns the branded core Output under `.data` (FR-004);
 *  - 'markdown' then 'html' for ONE intent derive from the SAME underlying plan — bi-modal, never a
 *    fifth SDK-only shape (NFR-001). An unrecognized audience is TODO(Q5) (the wire still rejects it).
 *
 * Creds-free / offline-deterministic: in-process transport over the fake deployment.
 */

import { describe, it, expect } from "vitest";
import { createEverClient } from "@ever-zero/client";
import type { ResourceRef } from "@ever-zero/client";
import { isOutputPayload } from "@ever-zero/core";
import { createFakeDeployment, createInProcessTransport } from "./fakes/fake-deployment.js";

const CAREERS: ResourceRef = { path: "/careers" };

function makeClient(defaultAudience?: "html" | "markdown" | "json" | "mcp") {
  return createEverClient({
    baseUrl: "http://localhost:3000",
    ...(defaultAudience ? { defaultAudience } : {}),
    transport: createInProcessTransport(createFakeDeployment()),
  });
}

describe("client.fetch — default audience reporting (FR-002, FR-003)", () => {
  it("reports the client default audience ('json') when the call omits one", async () => {
    const client = makeClient();
    const res = await client.fetch(CAREERS);
    expect(res.audience).toBe("json");
    expect(res.resource).toEqual(CAREERS);
    expect(res.status).toBe(200);
  });

  it("honours an explicit defaultAudience on the client", async () => {
    const client = makeClient("markdown");
    const res = await client.fetch(CAREERS);
    expect(res.audience).toBe("markdown");
  });
});

describe("client.fetch — the structured (json) projection (FR-004)", () => {
  it("returns the branded core Output under a typed .data accessor", async () => {
    const client = makeClient();
    const res = await client.fetch(CAREERS, { audience: "json" });
    expect(res.audience).toBe("json");
    // The branded Output is structurally an OutputPayload (plan + schema) — inert, never executed.
    expect(isOutputPayload(res.data)).toBe(true);
    expect(res.provenance).toBeDefined();
  });
});

describe("client.fetch — bi-modal: one plan, every audience (NFR-001, P7)", () => {
  it("'markdown' then 'html' for ONE intent both derive from the same underlying plan", async () => {
    const deployment = createFakeDeployment();
    const client = createEverClient({
      baseUrl: "http://localhost:3000",
      transport: createInProcessTransport(deployment),
    });
    const planKey = deployment.planKeyFor(CAREERS);

    const md = await client.fetch<string>(CAREERS, { audience: "markdown" });
    const html = await client.fetch<string>(CAREERS, { audience: "html" });

    expect(md.audience).toBe("markdown");
    expect(html.audience).toBe("html");
    // Both projections embed the SAME plan key — never a fifth, SDK-only representation.
    expect(String(md.data)).toContain(planKey);
    expect(String(html.data)).toContain(planKey);
  });
});

describe("session.send — turn projects the same surface as fetch", () => {
  it("send(input) resolves a typed, provenance-carrying EverResponse", async () => {
    const client = makeClient();
    const session = await client.session();
    const res = await session.send("hello", { audience: "json" });
    expect(res.audience).toBe("json");
    expect(isOutputPayload(res.data)).toBe(true);
    expect(res.provenance).toBeDefined();
  });
});
