/**
 * @ever-zero/proto-mcp — DEEP canonicalization of a `tools/call` filter (NFR-004 hardening).
 *
 * The cache key derived from the Intent must match the human GET's, differing only in `audience`.
 * Top-level key sorting alone is insufficient when a filter value is itself a nested object: two
 * callers spelling `{ range: { min, max } }` in different key orders must still normalize to a
 * bit-identical Intent. These tests pin that deep stability (complements intent-mapping.test.ts).
 */

import { describe, expect, it } from "vitest";
import type { StandardSchemaV1 } from "@ever-zero/core";

import { mcpSurfaceFromSchema } from "../src/surface.js";
import { mapCallToIntent } from "../src/map-call-to-intent.js";
import type { DataDefinition } from "../src/data-definition.js";

/** A permissive Standard-Schema that accepts any value — lets us pass nested/array filter values. */
const any: StandardSchemaV1 = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (v: unknown) => ({ value: v }),
  },
};

const jobs: DataDefinition = {
  collections: [
    {
      name: "jobs",
      fields: [
        { name: "range", schema: any, filterable: true },
        { name: "tags", schema: any, filterable: true },
        { name: "team", schema: any, filterable: true },
      ],
    },
  ],
  get types() {
    return this.collections;
  },
};

const surface = mcpSurfaceFromSchema(jobs);

describe("mapCallToIntent — deep canonicalization (NFR-004)", () => {
  it("normalizes NESTED filter objects to a bit-identical Intent regardless of inner key order", async () => {
    const a = await mapCallToIntent("list_jobs", { range: { min: 1, max: 9 } }, surface);
    const b = await mapCallToIntent("list_jobs", { range: { max: 9, min: 1 } }, surface);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("preserves ARRAY order inside a filter value (order is semantically meaningful)", async () => {
    const intent = await mapCallToIntent("list_jobs", { tags: ["b", "a", "c"] }, surface);
    expect(intent).toEqual({ collection: "jobs", filter: { tags: ["b", "a", "c"] } });
  });

  it("canonicalizes objects WITHIN arrays at every depth", async () => {
    const a = await mapCallToIntent(
      "list_jobs",
      { tags: [{ z: 1, a: 2 }] },
      surface,
    );
    const b = await mapCallToIntent(
      "list_jobs",
      { tags: [{ a: 2, z: 1 }] },
      surface,
    );
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("still produces a bit-identical Intent across top-level arg order (regression-safe)", async () => {
    const a = await mapCallToIntent("list_jobs", { team: "robotics", range: { min: 1 } }, surface);
    const b = await mapCallToIntent("list_jobs", { range: { min: 1 }, team: "robotics" }, surface);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
