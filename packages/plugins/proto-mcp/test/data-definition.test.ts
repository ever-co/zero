/**
 * @ever-zero/proto-mcp — the typed VIEW + structural validation of the one data definition.
 *
 * Covers the additive helpers/guards on `data-definition.ts`: `findField`, `isCapability`,
 * `CAPABILITIES`, and `assertValidDataDefinition` (the registration-time structural gate that turns
 * a silent mis-generation — colliding tools, an unvalidatable arg — into a clear early error).
 */

import { describe, expect, it } from "vitest";
import type { StandardSchemaV1 } from "@ever-zero/core";

import {
  assertValidDataDefinition,
  CAPABILITIES,
  filterableFields,
  findCollection,
  findField,
  InvalidDataDefinitionError,
  isCapability,
} from "../src/data-definition.js";
import type { CollectionDef, DataDefinition } from "../src/data-definition.js";

const str: StandardSchemaV1 = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (v: unknown) =>
      typeof v === "string" ? { value: v } : { issues: [{ message: "expected string" }] },
  },
};

function def(collections: CollectionDef[]): DataDefinition {
  return {
    collections,
    get types() {
      return this.collections;
    },
  };
}

const jobs: DataDefinition = def([
  {
    name: "jobs",
    fields: [
      { name: "title", schema: str },
      { name: "team", schema: str, filterable: true },
    ],
  },
]);

describe("findCollection / findField", () => {
  it("finds an existing collection and returns undefined for a missing one", () => {
    expect(findCollection(jobs, "jobs")?.name).toBe("jobs");
    expect(findCollection(jobs, "ghosts")).toBeUndefined();
  });

  it("finds a field by name within a collection (and undefined when absent)", () => {
    const collection = findCollection(jobs, "jobs")!;
    expect(findField(collection, "team")?.filterable).toBe(true);
    expect(findField(collection, "missing")).toBeUndefined();
  });
});

describe("isCapability / CAPABILITIES", () => {
  it("recognises the two capabilities and rejects anything else", () => {
    expect(isCapability("read")).toBe(true);
    expect(isCapability("act")).toBe(true);
    expect(isCapability("write")).toBe(false);
    expect(isCapability(undefined)).toBe(false);
    expect(isCapability(42)).toBe(false);
  });

  it("exposes the canonical ordered capability set", () => {
    expect(CAPABILITIES).toEqual(["read", "act"]);
  });
});

describe("assertValidDataDefinition", () => {
  it("accepts a structurally-valid definition (no throw)", () => {
    expect(() => assertValidDataDefinition(jobs)).not.toThrow();
  });

  it("rejects a duplicate collection name (would collide generated tools/resources, FR-002)", () => {
    const dup = def([
      { name: "jobs", fields: [{ name: "team", schema: str }] },
      { name: "jobs", fields: [{ name: "team", schema: str }] },
    ]);
    expect(() => assertValidDataDefinition(dup)).toThrow(InvalidDataDefinitionError);
    expect(() => assertValidDataDefinition(dup)).toThrow(/duplicate collection name 'jobs'/);
  });

  it("rejects a duplicate field name within a collection (ambiguous filter arg, FR-013)", () => {
    const dup = def([
      {
        name: "jobs",
        fields: [
          { name: "team", schema: str },
          { name: "team", schema: str },
        ],
      },
    ]);
    expect(() => assertValidDataDefinition(dup)).toThrow(/duplicate field name 'team'/);
  });

  it("rejects an empty collection name", () => {
    const bad = def([{ name: "", fields: [] }]);
    expect(() => assertValidDataDefinition(bad)).toThrow(/non-empty string/);
  });

  it("rejects an empty / non-string field name (generated tool arg would be unnamed)", () => {
    // An empty field name -> the per-field name guard throws (data-definition.ts 129-134).
    const bad = def([{ name: "jobs", fields: [{ name: "", schema: str }] }]);
    expect(() => assertValidDataDefinition(bad)).toThrow(InvalidDataDefinitionError);
    expect(() => assertValidDataDefinition(bad)).toThrow(
      /field name must be a non-empty string in collection 'jobs'/,
    );
  });

  it("rejects a field missing its Standard-Schema validator (cannot validate args)", () => {
    const bad = def([
      // The cast models authored input that violates the type contract at runtime.
      { name: "jobs", fields: [{ name: "team", schema: {} as StandardSchemaV1 }] },
    ]);
    const err = (() => {
      try {
        assertValidDataDefinition(bad);
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(InvalidDataDefinitionError);
    expect((err as InvalidDataDefinitionError).collection).toBe("jobs");
  });

  it("filterableFields still returns only filterable fields (unchanged)", () => {
    const collection = findCollection(jobs, "jobs")!;
    expect(filterableFields(collection).map((f) => f.name)).toEqual(["team"]);
  });
});
