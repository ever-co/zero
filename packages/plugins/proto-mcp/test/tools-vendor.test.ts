/**
 * @ever-zero/proto-mcp — the generated tool validators carry a consistent Standard-Schema vendor.
 *
 * Each generated `list_`/`get_` tool's `input` is a composed Standard-Schema; it now stamps the
 * shared `MCP_SCHEMA_VENDOR` so the schema's origin is discoverable (e.g. via `getSchemaVendor`).
 * This complements tools.test.ts (which covers the generated surface shape).
 */

import { describe, expect, it } from "vitest";
import { getSchemaVendor } from "@ever-zero/core";
import type { StandardSchemaV1 } from "@ever-zero/core";

import { mcpToolsFromCollection, MCP_SCHEMA_VENDOR } from "../src/tools-from-schema.js";
import type { CollectionDef } from "../src/data-definition.js";

const str: StandardSchemaV1 = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (v: unknown) =>
      typeof v === "string" ? { value: v } : { issues: [{ message: "expected string" }] },
  },
};

const collection: CollectionDef = {
  name: "jobs",
  fields: [
    { name: "title", schema: str },
    { name: "team", schema: str, filterable: true },
  ],
};

describe("generated tool validators — vendor", () => {
  it("stamps the shared MCP_SCHEMA_VENDOR on every generated tool input schema", () => {
    const tools = mcpToolsFromCollection(collection);
    for (const tool of tools) {
      expect(getSchemaVendor(tool.input)).toBe(MCP_SCHEMA_VENDOR);
    }
  });

  it("exposes the vendor constant", () => {
    expect(MCP_SCHEMA_VENDOR).toBe("ever-proto-mcp");
  });
});
