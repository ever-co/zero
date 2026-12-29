/** 057 FR-003. Exercise the official protocol transport offline with exact grants. */
import { expect, it, vi } from "vitest";
import { unwrap } from "@ever-zero/core";
import { callIntegration, type ConnectionGrant } from "../src/connection.js";

function fixture() {
  const authorize = vi.fn(async () => true);
  const resolve = vi.fn(() => "fixture");
  const fetcher: typeof fetch = async (input, init) => {
    expect(String(input)).toBe("https://mcp.linear.app/mcp");
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture");
    if (init?.method === "GET") return new Response(null, { status: 405 });
    const body = JSON.parse(String(init?.body));
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    const result = body.method === "initialize" ? {
      protocolVersion: body.params.protocolVersion,
      capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" },
    } : { content: [{ type: "text", text: body.params.arguments.query }] };
    return Response.json({ jsonrpc: "2.0", id: body.id, result });
  };
  const grant: ConnectionGrant = {
    integration: "connection/linear", hosts: ["mcp.linear.app"], tools: ["search"],
    credential: { name: "ISSUE_TOKEN", resolve }, authorize, fetch: fetcher,
  };
  return { grant, authorize, resolve };
}

it("authorizes a stable snapshot and returns untrusted tool output", async () => {
  const { grant, resolve } = fixture();
  const data = { query: "before" };
  const result = callIntegration(grant, "search", data);
  data.query = "after";
  expect(unwrap(await result)).toMatchObject({ content: [{ text: "before" }] });
  expect(resolve).toHaveBeenCalledWith("ISSUE_TOKEN");
});

it("checks host, tool, cancellation and authorization before reading a secret", async () => {
  const { grant, resolve, authorize } = fixture();
  await expect(callIntegration(grant, "delete", {})).rejects.toThrow("grant");
  await expect(callIntegration({ ...grant, hosts: [] }, "search", {})).rejects.toThrow("grant");
  await expect(callIntegration(grant, "search", {}, AbortSignal.abort())).rejects.toThrow();
  expect(authorize).not.toHaveBeenCalled();
  authorize.mockResolvedValue(false);
  await expect(callIntegration(grant, "search", {})).rejects.toThrow("denied");
  expect(resolve).not.toHaveBeenCalled();
});
