/**
 * Shared test fixture: the careers-site `jobs` collection from the primary user story / §42.
 * Field schemas are tiny hand-rolled Standard-Schema validators so the tests carry no validator
 * vendor; a real site authors these via Zod-via-Standard-Schema (Appendix L.3).
 */

import type { StandardSchemaV1 } from "@ever-zero/core";
import type { DataDefinition } from "../src/data-definition.js";

/** A trivial Standard-Schema that accepts any non-empty string. */
export function stringSchema(): StandardSchemaV1<string, string> {
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: (value: unknown) =>
        typeof value === "string" && value.length > 0
          ? { value }
          : { issues: [{ message: "expected a non-empty string" }] },
    },
  };
}

/** A trivial Standard-Schema that accepts the strings 'true' | 'false' and yields a boolean. */
export function booleanSchema(): StandardSchemaV1<string, boolean> {
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: (value: unknown) =>
        value === "true"
          ? { value: true }
          : value === "false"
            ? { value: false }
            : { issues: [{ message: "expected 'true' or 'false'" }] },
    },
  };
}

export const jobsDefinition: DataDefinition = (() => {
  const collections = [
    {
      name: "jobs",
      fields: [
        { name: "title", schema: stringSchema() },
        { name: "team", schema: stringSchema(), filterable: true, description: "owning team" },
        // `remote` is a hand-rolled (non-Zod) boolean. It carries the portable `jsonSchema` hint
        // so the OpenAPI lowering emits `{type:'boolean'}` rather than degrading to `string`.
        {
          name: "remote",
          schema: booleanSchema(),
          filterable: true,
          jsonSchema: { type: "boolean" as const },
        },
      ],
      guidance: "Describe each open role plainly; never invent benefits or compensation.",
    },
  ];
  return { collections, types: collections };
})();
