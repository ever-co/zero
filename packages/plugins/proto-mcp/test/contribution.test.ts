/**
 * @ever-zero/proto-mcp — the ProtocolContribution + its Fetch handler.
 *
 * Asserts the REAL implemented behavior of `mcpContribution()`:
 *   - it claims the stable `/mcp` path (NFR-006) with read-only capability and least-privilege
 *     (empty) `needs` (FR-016, NFR-009);
 *   - `build(dataSchema)` returns a Fetch handler whose GET advertises the surface (discovery),
 *     whose POST drives a REAL JSON-RPC request through the bundled SDK's Web-standard
 *     Streamable-HTTP transport and returns a real (non-501) result, and whose other verbs are 405.
 *
 * The transport is the SDK's real `WebStandardStreamableHTTPServerTransport` running in-process
 * (stateless, JSON-response mode); no network/fs is touched.
 */

import { describe, expect, it } from "vitest";
import type { StandardSchemaV1 } from "@ever-zero/core";

import { mcpContribution, MCP_PATH } from "../src/contribution.js";
import type { DataDefinition } from "../src/data-definition.js";

const str: StandardSchemaV1 = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (v: unknown) =>
      typeof v === "string" ? { value: v } : { issues: [{ message: "expected string" }] },
  },
};

const jobs: DataDefinition = {
  collections: [
    {
      name: "jobs",
      fields: [{ name: "team", schema: str, filterable: true }],
    },
  ],
  get types() {
    return this.collections;
  },
};

describe("mcpContribution", () => {
  it("declares the stable /mcp path, read-only capability, and least-privilege needs", () => {
    const c = mcpContribution();
    expect(c.path).toBe(MCP_PATH);
    expect(c.path).toBe("/mcp");
    expect(c.capabilities).toEqual(["read"]);
    // Empty needs = least privilege: MCP reads live data through resolved providers, never
    // declaring its own network/fs/secret grants (FR-016, NFR-009).
    expect(c.needs?.network ?? []).toEqual([]);
    expect(c.needs?.secrets ?? []).toEqual([]);
    expect(c.needs?.fs ?? []).toEqual([]);
  });

  it("does NOT advertise the 'act' capability (read-first day-0, D5)", () => {
    expect(mcpContribution().capabilities).not.toContain("act");
  });

  it("build() returns a Fetch handler that advertises the surface on GET (discovery)", async () => {
    const handler = mcpContribution().build(jobs);
    const res = await handler(new Request("https://site.test/mcp", { method: "GET" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = (await res.json()) as {
      protocol: string;
      transport: string;
      server: { name: string };
    };
    expect(body.protocol).toBe("mcp");
    expect(body.transport).toBe("streamable-http");
    expect(body.server.name).toBe("@ever-zero/proto-mcp");
  });

  it("POST drives a REAL tools/list JSON-RPC request through the SDK transport (non-501)", async () => {
    const handler = mcpContribution().build(jobs);
    const res = await handler(
      new Request("https://site.test/mcp", {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 }),
        headers: {
          "content-type": "application/json",
          // Streamable-HTTP requires the client advertise both JSON and SSE acceptance.
          accept: "application/json, text/event-stream",
        },
      }),
    );
    // The transport is REAL: it returns 200 with a JSON-RPC result, never the old 501 stub.
    expect(res.status).toBe(200);
    expect(res.status).not.toBe(501);
    const body = (await res.json()) as {
      jsonrpc: string;
      id: number;
      result?: { tools: { name: string }[] };
    };
    expect(body.jsonrpc).toBe("2.0");
    expect(body.id).toBe(1);
    // The generated surface really reached the wire: the jobs collection's read tools are listed.
    const names = (body.result?.tools ?? []).map((t) => t.name).sort();
    expect(names).toContain("list_jobs");
    expect(names).toContain("get_jobs");
  });

  it("rejects unsupported HTTP verbs (PUT) with 405", async () => {
    // GET (discovery), POST (JSON-RPC) and DELETE (MCP session termination) are now real transport
    // verbs; PUT/PATCH/etc. remain unsupported and answer 405.
    const handler = mcpContribution().build(jobs);
    const res = await handler(new Request("https://site.test/mcp", { method: "PUT" }));
    expect(res.status).toBe(405);
  });
});
