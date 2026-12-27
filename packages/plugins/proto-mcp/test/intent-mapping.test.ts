/**
 * @ever-zero/proto-mcp — the highest-risk unit: `tools/call` -> the SAME typed Intent a human GET resolves
 * to (FR-010). Asserts canonical, order-independent intent + rejection of bad args (FR-013).
 */

import { describe, expect, it } from "vitest";
import type { StandardSchemaV1 } from "@ever-zero/core";

import { mcpSurfaceFromSchema } from "../src/surface.js";
import { mapCallToIntent, McpCallError } from "../src/map-call-to-intent.js";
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
      fields: [
        { name: "title", schema: str },
        { name: "team", schema: str, filterable: true },
        { name: "location", schema: str, filterable: true },
      ],
    },
  ],
  get types() {
    return this.collections;
  },
};

const surface = mcpSurfaceFromSchema(jobs);

describe("mapCallToIntent", () => {
  it("normalizes list_jobs{team} to a canonical Intent", async () => {
    const intent = await mapCallToIntent("list_jobs", { team: "robotics" }, surface);
    expect(intent).toEqual({ collection: "jobs", filter: { team: "robotics" } });
  });

  it("produces an order-independent (bit-identical) intent regardless of arg order", async () => {
    const a = await mapCallToIntent("list_jobs", { team: "robotics", location: "nyc" }, surface);
    const b = await mapCallToIntent("list_jobs", { location: "nyc", team: "robotics" }, surface);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("maps get_jobs{id} to a single-record intent", async () => {
    const intent = await mapCallToIntent("get_jobs", { id: "j-42" }, surface);
    expect(intent).toEqual({ collection: "jobs", id: "j-42" });
  });

  it("rejects an unknown tool", async () => {
    await expect(mapCallToIntent("delete_jobs", {}, surface)).rejects.toBeInstanceOf(McpCallError);
  });

  it("rejects an unknown filter field (FR-013)", async () => {
    await expect(
      mapCallToIntent("list_jobs", { salary: 100 }, surface),
    ).rejects.toBeInstanceOf(McpCallError);
  });

  it("rejects a get call missing id (FR-013)", async () => {
    await expect(mapCallToIntent("get_jobs", {}, surface)).rejects.toBeInstanceOf(McpCallError);
  });
});
