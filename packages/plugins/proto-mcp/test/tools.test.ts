/**
 * @ever-zero/proto-mcp — schema -> MCP surface generation (FR-002). Asserts the read-first default
 * mapping (D5): list_/get_ tools, one resource per collection, prompts only where guidance exists.
 */

import { describe, expect, it } from "vitest";
import type { StandardSchemaV1 } from "@ever-zero/core";

import { mcpSurfaceFromSchema } from "../src/surface.js";
import type { DataDefinition } from "../src/data-definition.js";

/** A trivial Standard-Schema string validator (no vendor) for fixtures. */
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
      guidance: "Describe each open role plainly; never invent benefits or compensation.",
    },
  ],
  get types() {
    return this.collections;
  },
};

describe("mcpSurfaceFromSchema", () => {
  it("generates list_ and get_ read tools per collection", () => {
    const surface = mcpSurfaceFromSchema(jobs);
    const names = surface.tools.map((t) => t.name).sort();
    expect(names).toEqual(["get_jobs", "list_jobs"]);
    expect(surface.tools.every((t) => t.capability === "read")).toBe(true);
  });

  it("generates one resource per collection", () => {
    const surface = mcpSurfaceFromSchema(jobs);
    expect(surface.resources).toHaveLength(1);
    expect(surface.resources[0]?.uri).toBe("ever://jobs");
  });

  it("generates a prompt only when guidance is declared", () => {
    const surface = mcpSurfaceFromSchema(jobs);
    expect(surface.prompts).toHaveLength(1);
    expect(surface.prompts[0]?.from).toContain("never invent benefits");
  });
});
