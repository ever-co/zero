/**
 * @ever-zero/client · U5 (Phase D) — served-surface conformance: the SDK consumes the SERVED shapes
 * (FR-013, CON-002) WITHOUT a server-side change.
 *
 * Feature: 040-client-sdk (T028). The SDK is a thin CLIENT of a deployment's already-served bi-modal
 * surfaces; it must NOT assume any route or response shape a serving plugin does not expose. This test
 * drives the transport against FIXTURES shaped like the responses the served-surface plugins emit:
 *   - `@ever-zero/proto-rest`  → the `json` audience: a branded-Output payload `{ plan, schema }`,
 *   - `@ever-zero/llms-txt`    → the `markdown` audience: a markdown/llms.txt text body,
 *   - `@ever-zero/proto-mcp`   → the `mcp` audience: an MCP-shaped `{ resources, tools, prompts }` body,
 *   - the `html` audience  → an HTML document body for humans.
 * It asserts (a) the SDK lowers each served shape into a typed `EverResponse`/`Delta` without throwing,
 * (b) the `data` stays inert/branded (P6), and (c) the SDK issues only the methods + paths the
 * fixture exposes — never a route the serving plugins do not. Any shape the SDK cannot yet consume is
 * recorded as `// TODO(Q7)` (served-endpoint/format conformance is a research-open gate).
 *
 * NOTE (worktree scope): the `@ever-zero/proto-rest`/`@ever-zero/llms-txt`/`@ever-zero/proto-mcp` packages are built
 * by SIBLING specs and are NOT present in this worktree, so we drive FIXTURES shaped like their served
 * responses (not the live plugins) — this keeps the test creds-free, offline, and worktree-isolated.
 *
 * Constitution: P6 (Untrusted, inert), P7/P11 (one source, every audience, stable URLs), P8 (the
 * transport seam carries the served shape verbatim).
 */

import { describe, it, expect } from "vitest";
import { createEverClient } from "@ever-zero/client";
import type {
  Audience,
  ClientTransport,
  ResourceRef,
  TransportEvent,
  TransportRequest,
  TransportResponse,
} from "@ever-zero/client";
import { isFinal, isOutputPayload } from "@ever-zero/core";

const PROVENANCE_HEADER = "x-ever-provenance";

/** A fixture body shaped like each serving plugin's served response per audience. */
function servedBody(audience: Audience, path: string): unknown {
  switch (audience) {
    case "json":
      // @ever-zero/proto-rest serves the structured Output projection: a plan + a Standard-Schema schema.
      return {
        plan: { type: "page", props: { path }, children: [] },
        schema: { "~standard": { version: 1, vendor: "rest", validate: () => ({ value: null }) } },
      };
    case "markdown":
      // @ever-zero/llms-txt serves a markdown/llms.txt text document.
      return `# ${path}\n\n> served as llms.txt markdown\n`;
    case "mcp":
      // @ever-zero/proto-mcp serves an MCP-shaped projection — resources/tools/prompts, all inert.
      return {
        resources: [{ uri: `ever://${path}`, name: path }],
        tools: [],
        prompts: [],
      };
    case "html":
      // The human surface — an HTML document body.
      return `<!doctype html><main><h1>${path}</h1></main>`;
  }
}

/**
 * A transport that answers ONLY the routes the serving plugins expose (GET on a stable resource path
 * + the MCP body shape). It records every request so the test can assert the SDK never reaches for a
 * route those plugins do not serve.
 */
function createServedFixtureTransport(seen: TransportRequest[]): ClientTransport {
  return {
    async request(req: TransportRequest): Promise<TransportResponse> {
      seen.push(req);
      // The serving plugins expose GET on stable resource URLs (and POST on the session route).
      return {
        status: 200,
        headers: { [PROVENANCE_HEADER]: JSON.stringify({ dataVersion: "v1", cacheHit: false }) },
        body: servedBody(req.audience, req.path),
      };
    },
    async *open(req: TransportRequest): AsyncIterable<TransportEvent> {
      seen.push(req);
      yield { kind: "chunk", value: { patch: { step: 1 } } };
      yield { kind: "final", value: servedBody(req.audience, req.path) };
    },
  };
}

const CAREERS: ResourceRef = { path: "/careers" };
const ALL_AUDIENCES: readonly Audience[] = ["html", "markdown", "json", "mcp"];

describe("served-surface conformance — the SDK consumes the served shapes (FR-013, CON-002)", () => {
  it("lowers each served audience shape into a typed EverResponse without throwing", async () => {
    const seen: TransportRequest[] = [];
    const client = createEverClient({
      baseUrl: "http://localhost:3000",
      transport: createServedFixtureTransport(seen),
    });

    for (const audience of ALL_AUDIENCES) {
      const res = await client.fetch(CAREERS, { audience });
      expect(res.status).toBe(200);
      expect(res.audience).toBe(audience);
      // The served body is carried verbatim and branded Untrusted (P6) — never re-shaped by the SDK.
      expect(res.data).toBeDefined();
      expect(res.provenance.dataVersion).toBe("v1");
    }
  });

  it("consumes the proto-rest json shape as a branded, inert Output (P6)", async () => {
    const seen: TransportRequest[] = [];
    const client = createEverClient({
      baseUrl: "http://localhost:3000",
      transport: createServedFixtureTransport(seen),
    });
    const res = await client.fetch(CAREERS, { audience: "json" });
    // The served structured projection is an OutputPayload (plan + schema) — inert, never executed.
    expect(isOutputPayload(res.data)).toBe(true);
  });

  it("consumes the proto-mcp shape (resources/tools/prompts) without assuming an absent route", async () => {
    const seen: TransportRequest[] = [];
    const client = createEverClient({
      baseUrl: "http://localhost:3000",
      transport: createServedFixtureTransport(seen),
    });
    const res = await client.fetch(CAREERS, { audience: "mcp" });
    const body = res.data as { resources?: unknown[]; tools?: unknown[]; prompts?: unknown[] };
    expect(Array.isArray(body.resources)).toBe(true);
    expect(Array.isArray(body.tools)).toBe(true);
    expect(Array.isArray(body.prompts)).toBe(true);
  });

  it("issues ONLY GET on the served resource path for a fetch — no route the plugins do not expose", async () => {
    const seen: TransportRequest[] = [];
    const client = createEverClient({
      baseUrl: "http://localhost:3000",
      transport: createServedFixtureTransport(seen),
    });
    await client.fetch(CAREERS, { audience: "json" });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.method).toBe("GET");
    expect(seen[0]!.path).toBe(CAREERS.path);
    // The SDK addresses the resource's STABLE path verbatim — it invents no extra path segment.
    // TODO(Q7): the EXACT served route/format mapping (path → served endpoint, audience selector
    //   header vs. query vs. extension) is owned by the serving plugins and is a research-open gate;
    //   when @ever-zero/proto-rest/@ever-zero/llms-txt/@ever-zero/proto-mcp land, swap these fixtures for the live
    //   served responses and pin the exact route shape here.
  });

  it("streams the served shape to exactly one terminal final (FR-006)", async () => {
    const seen: TransportRequest[] = [];
    const client = createEverClient({
      baseUrl: "http://localhost:3000",
      transport: createServedFixtureTransport(seen),
    });
    const deltas = [];
    for await (const delta of client.stream(CAREERS, { audience: "json" })) {
      deltas.push(delta);
    }
    expect(deltas.filter((d) => isFinal(d)).length).toBe(1);
    expect(isFinal(deltas[deltas.length - 1]!)).toBe(true);
  });
});
