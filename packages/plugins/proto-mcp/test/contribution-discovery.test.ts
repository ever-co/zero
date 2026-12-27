/**
 * @ever-zero/proto-mcp — the contribution's GET discovery payload (additive enrichments).
 *
 * The discovery endpoint now advertises (a) the generated surface counts (tools/resources/prompts),
 * derived deterministically from the data definition, and (b) a configurable `serverInfo` identity.
 * The original keys (`protocol`, `transport`, `server.name`) are unchanged — covered by
 * contribution.test.ts; these tests pin the additions and the configurability.
 */

import { describe, expect, it } from "vitest";
import type { StandardSchemaV1 } from "@ever-zero/core";

import { mcpContribution } from "../src/contribution.js";
import type { DataDefinition } from "../src/data-definition.js";

const str: StandardSchemaV1 = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (v: unknown) =>
      typeof v === "string" ? { value: v } : { issues: [{ message: "expected string" }] },
  },
};

const twoCollections: DataDefinition = {
  collections: [
    {
      name: "jobs",
      fields: [{ name: "team", schema: str, filterable: true }],
      guidance: "Describe roles plainly.",
    },
    {
      name: "people",
      fields: [{ name: "name", schema: str, filterable: true }],
      // no guidance -> no prompt
    },
  ],
  get types() {
    return this.collections;
  },
};

interface DiscoveryBody {
  protocol: string;
  transport: string;
  server: { name: string; version: string };
  capabilities: { tools: number; resources: number; prompts: number };
}

describe("GET discovery — surface counts", () => {
  it("advertises the generated tool/resource/prompt counts (NFR-006)", async () => {
    const handler = mcpContribution().build(twoCollections);
    const res = await handler(new Request("https://site.test/mcp", { method: "GET" }));
    const body = (await res.json()) as DiscoveryBody;

    // 2 collections -> list_+get_ per collection = 4 tools; 1 resource per collection = 2; only the
    // collection with guidance yields a prompt = 1.
    expect(body.capabilities).toEqual({ tools: 4, resources: 2, prompts: 1 });
    // Original keys unchanged.
    expect(body.protocol).toBe("mcp");
    expect(body.transport).toBe("streamable-http");
    expect(body.server.name).toBe("@ever-zero/proto-mcp");
  });
});

describe("GET discovery — configurable server identity", () => {
  it("reflects a custom serverInfo on the discovery payload", async () => {
    const handler = mcpContribution({
      serverInfo: { name: "acme-site", version: "9.9.9" },
    }).build(twoCollections);
    const res = await handler(new Request("https://site.test/mcp", { method: "GET" }));
    const body = (await res.json()) as DiscoveryBody;
    expect(body.server).toEqual({ name: "acme-site", version: "9.9.9" });
  });

  it("defaults to the package identity when serverInfo is omitted", async () => {
    const handler = mcpContribution().build(twoCollections);
    const res = await handler(new Request("https://site.test/mcp", { method: "GET" }));
    const body = (await res.json()) as DiscoveryBody;
    expect(body.server).toEqual({ name: "@ever-zero/proto-mcp", version: "0.0.0" });
  });
});
