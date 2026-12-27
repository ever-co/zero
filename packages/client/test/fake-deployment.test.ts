/**
 * @ever-zero/client · U2 (Phase A setup) — tests for the deterministic, creds-free fake deployment.
 *
 * Feature: 040-client-sdk. These tests DRIVE test/fakes/fake-deployment.ts (T006): an in-memory
 * four-audience responder (html/markdown/json/mcp from ONE fixed plan per intent), a fake session
 * store (open/resume/close by id), a scripted incremental stream (chunks then exactly one final),
 * and scripted structured errors. Creds-free / offline-deterministic: no network, no model, no
 * secret. The in-process ClientTransport substitutes the swappable seam (P8) so call sites are
 * unchanged.
 *
 * The SAME-plan-behind-all-audiences invariant (NFR-001) is the load-bearing assertion here.
 */

import { describe, it, expect } from "vitest";
import type { Audience, ClientTransport, TransportRequest } from "@ever-zero/client";
import { createEverClient } from "@ever-zero/client";
import { isDelta, isFinal } from "@ever-zero/core";
import {
  createFakeDeployment,
  createInProcessTransport,
} from "./fakes/fake-deployment.js";

const AUDIENCES: readonly Audience[] = ["html", "markdown", "json", "mcp"];

describe("fake deployment — four audiences, one plan (NFR-001)", () => {
  it("answers all four audiences from the SAME underlying plan for one intent", async () => {
    const deployment = createFakeDeployment();
    const intentKey = deployment.planKeyFor({ path: "/careers" });

    for (const audience of AUDIENCES) {
      const res = await deployment.respond({
        method: "GET",
        path: "/careers",
        audience,
      });
      expect(res.status).toBe(200);
      // Every audience is a projection of the SAME plan id — never a fifth SDK-only shape.
      expect(deployment.planKeyOf(res)).toBe(intentKey);
    }
  });

  it("carries provenance on the structured (json) projection", async () => {
    const deployment = createFakeDeployment();
    const res = await deployment.respond({ method: "GET", path: "/careers", audience: "json" });
    expect(res.headers["x-ever-provenance"]).toBeTypeOf("string");
  });
});

describe("fake deployment — scripted structured errors", () => {
  it("returns a 401-shaped unauthorized error for a guarded path", async () => {
    const deployment = createFakeDeployment();
    const res = await deployment.respond({ method: "GET", path: "/secret", audience: "json" });
    expect(res.status).toBe(401);
  });

  it("returns a 404-shaped not-found error for an unknown path", async () => {
    const deployment = createFakeDeployment();
    const res = await deployment.respond({ method: "GET", path: "/nope", audience: "json" });
    expect(res.status).toBe(404);
  });

  it("returns an audience-unsupported error when an audience is absent", async () => {
    const deployment = createFakeDeployment({ audiences: ["json"] });
    const res = await deployment.respond({ method: "GET", path: "/careers", audience: "html" });
    expect(res.status).toBe(406);
  });
});

describe("fake deployment — fake session store (open/resume/close)", () => {
  it("opens a session with a stable id and resumes the SAME conversation by id", () => {
    const deployment = createFakeDeployment();
    const a = deployment.openSession();
    expect(a.id).toBeTypeOf("string");
    const resumed = deployment.resumeSession(a.id);
    expect(resumed.id).toBe(a.id);
    // resuming twice never forks a new conversation
    expect(deployment.resumeSession(a.id).id).toBe(a.id);
  });

  it("closes a session handle without throwing", () => {
    const deployment = createFakeDeployment();
    const s = deployment.openSession();
    expect(() => deployment.closeSession(s.id)).not.toThrow();
  });
});

describe("fake deployment — scripted incremental stream (chunks then one final)", () => {
  it("emits one-or-more chunks then EXACTLY one terminal final", async () => {
    const deployment = createFakeDeployment();
    const events = [];
    for await (const ev of deployment.streamTurn({ method: "GET", path: "/careers", audience: "json" })) {
      events.push(ev);
    }
    const chunks = events.filter((e) => e.kind === "chunk");
    const finals = events.filter((e) => e.kind === "final");
    expect(chunks.length).toBeGreaterThan(0);
    expect(finals.length).toBe(1);
    // the final is the LAST event (terminal)
    expect(events[events.length - 1]?.kind).toBe("final");
  });
});

describe("in-process ClientTransport (swappable seam, P8)", () => {
  it("request() returns the wire TransportResponse the deployment scripted", async () => {
    const transport = createInProcessTransport(createFakeDeployment());
    const res = await transport.request({ method: "GET", path: "/careers", audience: "json" });
    expect(res.status).toBe(200);
    expect(res.body).toBeDefined();
  });

  it("open() yields wire TransportEvents that lower to valid core Deltas", async () => {
    const transport = createInProcessTransport(createFakeDeployment());
    let sawFinal = false;
    for await (const ev of transport.open({ method: "GET", path: "/careers", audience: "json" })) {
      if (ev.kind === "final") {
        sawFinal = true;
        // the scripted final value lowers to a structurally-valid core Delta
        const delta = { kind: "final", output: ev.value } as unknown;
        expect(isDelta(delta) && isFinal(delta as never)).toBe(true);
      }
    }
    expect(sawFinal).toBe(true);
  });
});

/** Wrap a transport to record the requests `info()` issues (proves the probe actually hits the wire). */
function countingTransport(inner: ClientTransport): {
  transport: ClientTransport;
  requests: TransportRequest[];
} {
  const requests: TransportRequest[] = [];
  return {
    requests,
    transport: {
      request(req) {
        requests.push(req);
        return inner.request(req);
      },
      open(req) {
        return inner.open(req);
      },
    },
  };
}

describe("client.info() — VERIFIABLE fields only, never a fabricated capability (040 FR-012, P5, Acc#11)", () => {
  it("against a deployment advertising ONLY rest/json does NOT claim all four audiences or mcp", async () => {
    // The deployment projects a SINGLE audience (json) — a REST/JSON-only surface, no html/markdown/mcp.
    const jsonOnly = createFakeDeployment({ audiences: ["json"] });
    const client = createEverClient({
      baseUrl: "http://localhost:3000",
      transport: createInProcessTransport(jsonOnly),
    });

    const info = await client.info();

    // The prior FABRICATION returned { audiences: ALL_AUDIENCES, mcp: true } for ANY deployment.
    // Honest info() must NEVER assert a capability it cannot verify — especially not the three
    // surfaces (html/markdown/mcp) this json-only deployment does NOT project.
    expect(info.audiences).not.toEqual(["html", "markdown", "json", "mcp"]);
    expect(info.mcp).not.toBe(true); // must be "unknown" here — mcp is unverifiable, never asserted
    expect(info.mcp).toBe("unknown");
    // audiences is OMITTED (unverifiable) rather than silently defaulted to all four.
    expect(info.audiences).toBeUndefined();
  });

  it("performs a REAL liveness probe over the transport — healthy reflects reachability, not a constant", async () => {
    // Reachable in-process deployment → the probe touches the wire and reports healthy=true.
    const up = countingTransport(createInProcessTransport(createFakeDeployment()));
    const liveClient = createEverClient({ baseUrl: "http://localhost:3000", transport: up.transport });
    const liveInfo = await liveClient.info();
    expect(up.requests.length).toBeGreaterThan(0); // a REAL request was issued (no fabricated health)
    expect(liveInfo.healthy).toBe(true);

    // A transport that FAILS to reach the deployment → healthy=false (never a hard-coded true).
    const downTransport: ClientTransport = {
      request() {
        return Promise.reject(new Error("connection refused"));
      },
      open() {
        // eslint-disable-next-line require-yield
        return (async function* () {
          throw new Error("connection refused");
        })();
      },
    };
    const downClient = createEverClient({ baseUrl: "http://localhost:3000", transport: downTransport });
    const downInfo = await downClient.info();
    expect(downInfo.healthy).toBe(false);
    // Even when unreachable, capabilities stay honest: never fabricated.
    expect(downInfo.mcp).toBe("unknown");
    expect(downInfo.audiences).toBeUndefined();
  });
});
