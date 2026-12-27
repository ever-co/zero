/**
 * @ever-zero/proto-mcp — the REAL Streamable-HTTP transport (audit gap #3).
 *
 * Before this, `mcpFetchHandler`'s POST branch returned a hardcoded `501 mcp_transport_pending`, so
 * every generated MCP tool/resource/prompt was uncallable over the wire. These tests drive REAL
 * JSON-RPC requests through the bundled SDK's `WebStandardStreamableHTTPServerTransport` (run in
 * stateless, JSON-response mode by `contribution.ts`) and assert that a real result — not a 501, not
 * a canned shape — comes back out of the generated surface.
 *
 * No network/fs: the transport runs in-process and we hand it real `Request` objects.
 */

import { describe, expect, it } from "vitest";
import type { StandardSchemaV1 } from "@ever-zero/core";

import { mcpContribution } from "../src/contribution.js";
import type { DataDefinition } from "../src/data-definition.js";
import type { PlanResolver } from "../src/server.js";
import type { Intent, ResponsePlan } from "../src/types.js";
import type { RenderEngineLike } from "../src/project-result.js";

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
      fields: [
        { name: "title", schema: str },
        { name: "team", schema: str, filterable: true },
      ],
      guidance: "Describe each open role plainly; never invent benefits.",
    },
  ],
  get types() {
    return this.collections;
  },
};

/** A GROUNDED resolver + a tiny render engine so a real tools/call returns real, projectable data. */
const GROUNDED_PLAN: ResponsePlan = {
  catalogId: "jobs",
  meta: { intent: "list_jobs", dataVersion: "v7" },
  records: [{ id: "j-1", title: "Robotics Engineer", team: "robotics" }],
  provenance: [{ uri: "ever://jobs/j-1", dataVersion: "v7" }],
};
const groundedResolver: PlanResolver = { resolve: () => GROUNDED_PLAN };
const echoEngine: RenderEngineLike = {
  project: (plan) => ({ body: JSON.stringify({ records: plan.records }), contentType: "application/json" }),
};

/** Headers every Streamable-HTTP POST must carry (the transport rejects others — real behavior). */
const POST_HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};

/** Drive one JSON-RPC message through the contribution's Fetch handler and parse the JSON-RPC reply. */
async function rpc(
  handler: (req: Request) => Promise<Response> | Response,
  message: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await handler(
    new Request("https://site.test/mcp", {
      method: "POST",
      headers: POST_HEADERS,
      body: JSON.stringify(message),
    }),
  );
  const body = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body };
}

describe("REAL Streamable-HTTP transport — tools/call reaches the generated surface", () => {
  it("a tools/call list_jobs returns a REAL grounded result (NOT the old 501 stub)", async () => {
    const handler = mcpContribution({ resolver: groundedResolver, engine: echoEngine }).build(jobs);

    const { status, body } = await rpc(handler, {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "list_jobs", arguments: { team: "robotics" } },
    });

    // The transport is real: a 200 JSON-RPC envelope, never the deferred-transport 501.
    expect(status).toBe(200);
    expect(status).not.toBe(501);
    expect(body.jsonrpc).toBe("2.0");
    expect(body.id).toBe(7);
    expect(body.error).toBeUndefined();

    // The generated tool handler actually ran: the grounded record was projected to agent-json and
    // carried back out through the transport as a real MCP tool result.
    const result = body.result as {
      isError?: boolean;
      content: { type: string; text: string }[];
    };
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.type).toBe("text");
    const parsed = JSON.parse(result.content[0]?.text ?? "{}") as {
      records: { title: string }[];
    };
    expect(parsed.records[0]?.title).toBe("Robotics Engineer");
  });

  it("the old stub error is GONE: the POST body is never `mcp_transport_pending`", async () => {
    const handler = mcpContribution({ resolver: groundedResolver, engine: echoEngine }).build(jobs);
    const { status, body } = await rpc(handler, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "list_jobs", arguments: { team: "robotics" } },
    });
    expect(status).not.toBe(501);
    expect((body as { error?: unknown }).error).not.toBe("mcp_transport_pending");
  });

  it("tools/list enumerates the GENERATED tool surface over the wire (FR-002)", async () => {
    const handler = mcpContribution().build(jobs);
    const { status, body } = await rpc(handler, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(status).toBe(200);
    const tools = (body.result as { tools: { name: string }[] }).tools.map((t) => t.name).sort();
    expect(tools).toEqual(["get_jobs", "list_jobs"]);
  });

  it("resources/list enumerates the GENERATED resource surface over the wire", async () => {
    const handler = mcpContribution().build(jobs);
    const { status, body } = await rpc(handler, { jsonrpc: "2.0", id: 3, method: "resources/list" });
    expect(status).toBe(200);
    const uris = (body.result as { resources: { uri: string }[] }).resources.map((r) => r.uri);
    expect(uris).toContain("ever://jobs");
  });

  it("prompts/list enumerates the GENERATED prompt surface over the wire (§72.5)", async () => {
    const handler = mcpContribution().build(jobs);
    const { status, body } = await rpc(handler, { jsonrpc: "2.0", id: 4, method: "prompts/list" });
    expect(status).toBe(200);
    const names = (body.result as { prompts: { name: string }[] }).prompts.map((p) => p.name);
    expect(names).toContain("jobs_guidance");
  });

  it("a real prompts/get returns the collection's authored guidance through the transport", async () => {
    const handler = mcpContribution({ resolver: groundedResolver }).build(jobs);
    const { status, body } = await rpc(handler, {
      jsonrpc: "2.0",
      id: 5,
      method: "prompts/get",
      params: { name: "jobs_guidance" },
    });
    expect(status).toBe(200);
    const result = body.result as { messages: { content: { text: string } }[] };
    expect(result.messages[0]?.content.text).toContain("never invent benefits");
  });

  it("a real initialize handshake negotiates the protocol through the transport", async () => {
    const handler = mcpContribution().build(jobs);
    const { status, body } = await rpc(handler, {
      jsonrpc: "2.0",
      id: 6,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      },
    });
    expect(status).toBe(200);
    const result = body.result as { serverInfo: { name: string }; protocolVersion: string };
    expect(result.serverInfo.name).toBe("@ever-zero/proto-mcp");
    expect(typeof result.protocolVersion).toBe("string");
  });

  it("the transport really enforces the Accept contract: a bare POST is rejected (not a 501 stub)", async () => {
    const handler = mcpContribution().build(jobs);
    // Missing the required `text/event-stream` accept -> the REAL transport answers 406, proving the
    // SDK transport (not our old inline stub) is processing the request.
    const res = await handler(
      new Request("https://site.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }),
      }),
    );
    expect(res.status).toBe(406);
    expect(res.status).not.toBe(501);
  });

  it("a tools/call on a custom serverInfo build still returns a real result", async () => {
    const handler = mcpContribution({
      resolver: groundedResolver,
      engine: echoEngine,
      serverInfo: { name: "acme-site", version: "9.9.9" },
    }).build(jobs);
    const { status, body } = await rpc(handler, {
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "list_jobs", arguments: { team: "robotics" } },
    });
    expect(status).toBe(200);
    const result = body.result as { content: { text: string }[] };
    const parsed = JSON.parse(result.content[0]?.text ?? "{}") as { records: unknown[] };
    expect(parsed.records.length).toBe(1);
  });
});
