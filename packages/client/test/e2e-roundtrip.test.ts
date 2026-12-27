/**
 * @ever-zero/client · U5 (Phase D) — the end-to-end SDK round-trip over the fake deployment.
 *
 * Feature: 040-client-sdk (T027, mapped: tasks.md `createClient`/`session()`/`turn`/`stream` →
 * contract `createEverClient`/`session()`/`fetch`+`send`/`stream`; `TurnResult` → `EverResponse`,
 * `StreamEvent` → core `Delta`). Drives the WHOLE surface as a consumer would, end-to-end:
 *   - `createEverClient` → `session()` → `send`/`fetch` across ALL FOUR audiences (FR-005/FR-007),
 *   - the SAME plan underlies every audience for ONE intent — bi-modal, no fifth shape (NFR-001),
 *   - `stream` to the ONE terminal `final` (FR-006),
 *   - the typed error path (a 404 lowered to `not-found`) (FR-010),
 * all creds-free and OFFLINE (in-process transport over the deterministic fake deployment).
 *
 * Constitution: P5 (provenance; typed failure), P6 (Untrusted data), P7/NFR-001 (one plan, every
 * audience), P8 (swapped transport, call sites unchanged), P9 (no secret — creds-free default).
 */

import { describe, it, expect } from "vitest";
import { createEverClient } from "@ever-zero/client";
import type { Audience, EverClient, EverClientError, ResourceRef } from "@ever-zero/client";
import { isFinal } from "@ever-zero/core";
import { createFakeDeployment, createInProcessTransport } from "./fakes/fake-deployment.js";

const CAREERS: ResourceRef = { path: "/careers" };
const ALL_AUDIENCES: readonly Audience[] = ["html", "markdown", "json", "mcp"];

/** A fresh client + the deployment it is bound to (so a test can assert plan keys). */
function makeClientWithDeployment(): {
  client: EverClient;
  deployment: ReturnType<typeof createFakeDeployment>;
} {
  const deployment = createFakeDeployment();
  const client = createEverClient({
    baseUrl: "http://localhost:3000",
    // No authTokenRef — exercises the creds-free default end-to-end (P9, FR-008).
    transport: createInProcessTransport(deployment),
  });
  return { client, deployment };
}

describe("e2e round-trip — createEverClient → session → fetch/send → stream → typed error", () => {
  it("fetches ONE intent across ALL four audiences, each backed by the SAME plan (NFR-001)", async () => {
    const { client, deployment } = makeClientWithDeployment();
    // The fake guarantees every audience is a projection of the SAME plan key for one intent path.
    const expectedPlanKey = deployment.planKeyFor(CAREERS); // = "plan:/careers"

    for (const audience of ALL_AUDIENCES) {
      const res = await client.fetch(CAREERS, { audience });
      expect(res.audience).toBe(audience);
      expect(res.resource).toEqual(CAREERS);
      expect(res.status).toBe(200);
      expect(res.provenance).toBeDefined();
      // Every audience is a PROJECTION of the SAME underlying intent — never a fifth SDK-only shape.
      // The intent PATH (the plan's stable identity) is embedded in every audience's body; the
      // html/markdown/mcp shapes also carry the literal plan key. Assert the shared intent path.
      expect(JSON.stringify(res.data)).toContain(CAREERS.path);
    }

    // The cross-audience invariant is anchored on ONE plan key for the intent (NFR-001) — the
    // html/markdown/mcp projections embed it literally; json embeds the same intent path it derives.
    const htmlRes = await client.fetch<string>(CAREERS, { audience: "html" });
    const mdRes = await client.fetch<string>(CAREERS, { audience: "markdown" });
    expect(String(htmlRes.data)).toContain(expectedPlanKey);
    expect(String(mdRes.data)).toContain(expectedPlanKey);
  });

  it("opens a durable session and sends a turn across all four audiences (FR-007/FR-011)", async () => {
    const { client, deployment } = makeClientWithDeployment();
    const session = await client.session();
    expect(session.id).toBeTypeOf("string");
    // Avoid an unused-binding lint while keeping the deployment handle available for the assertion.
    void deployment;

    for (const audience of ALL_AUDIENCES) {
      const res = await session.send("hello", { audience });
      expect(res.audience).toBe(audience);
      expect(res.status).toBe(200);
      // The turn projection derives from the SAME session intent across audiences (NFR-001): the
      // stable session path is embedded in every audience's body.
      expect(JSON.stringify(res.data)).toContain("/api/session");
    }
    await session.close();
  });

  it("resuming a session by id addresses the SAME conversation, never forks (FR-012)", async () => {
    const { client } = makeClientWithDeployment();
    const opened = await client.session();
    const resumed = await client.session({ resume: opened.id });
    expect(resumed.id).toBe(opened.id);
  });

  it("streams a turn to EXACTLY one terminal final, the last event (FR-006)", async () => {
    const { client } = makeClientWithDeployment();
    const session = await client.session();
    const deltas = [];
    for await (const delta of session.stream("hello", { audience: "json" })) {
      deltas.push(delta);
    }
    expect(deltas.length).toBeGreaterThan(1);
    expect(deltas.filter((d) => isFinal(d)).length).toBe(1);
    expect(isFinal(deltas[deltas.length - 1]!)).toBe(true);
  });

  it("surfaces a typed EverClientError on an unknown intent, never a fabricated success (FR-010)", async () => {
    const { client } = makeClientWithDeployment();
    let caught: EverClientError | undefined;
    try {
      await client.fetch({ path: "/nope-does-not-exist" }, { audience: "json" });
    } catch (err) {
      caught = err as EverClientError;
    }
    expect(caught).toBeDefined();
    expect(caught?.code).toBe("not-found");
    expect(caught?.status).toBe(404);
  });

  it("info() reports the deployment identity without fabricating capabilities (P5, FR-012)", async () => {
    const { client } = makeClientWithDeployment();
    const info = await client.info();
    expect(info.baseUrl).toBe("http://localhost:3000");
    // HONEST: a reachable in-process deployment probes healthy (the request touched the fake server,
    // even though "/" 404s — a 404 still proves the server is up).
    expect(info.healthy).toBe(true);
    // HONEST: with no capability-probe endpoint pinned (009/025), capabilities are NOT fabricated —
    // `audiences` is omitted and `mcp` is "unknown", NEVER all-four / mcp:true (the honesty rule).
    expect(info.audiences).toBeUndefined();
    expect(info.mcp).toBe("unknown");
  });
});
