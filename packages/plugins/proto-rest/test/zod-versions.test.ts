// SPDX-License-Identifier: Apache-2.0
/**
 * The OpenAPI lowering reads Zod's private `_def`, whose shape changed between Zod 3 and Zod 4. The
 * same schema written in either version must lower to the same JSON Schema.
 */
import { describe, expect, it } from "vitest";
import { z as z4 } from "zod";
import { z as z3 } from "zod/v3";
import type { DataDefinition, FieldDef } from "../src/data-definition.js";
import { openApiFromSchema } from "../src/openapi-from-schema.js";

enum Size {
  Small = 1,
  Large = 2,
}

/** Everything both versions spell the same way. */
function fields(z: typeof z4): FieldDef[] {
  const schemas = {
    text: z.string(),
    bounded: z.string().min(2).max(9),
    exact: z.string().length(4),
    pattern: z.string().regex(/^a+$/),
    email: z.string().email(),
    url: z.string().url(),
    uuid: z.string().uuid(),
    datetime: z.string().datetime(),
    integer: z.number().int().min(1).max(5),
    exclusive: z.number().gt(0).lt(1),
    step: z.number().multipleOf(5),
    flag: z.boolean(),
    choice: z.enum(["a", "b"]),
    size: z.nativeEnum(Size),
    literal: z.literal("x"),
    list: z.array(z.string().min(1)).min(1).max(3),
    pair: z.array(z.number()).length(2),
    nested: z.object({ n: z.number().int(), on: z.boolean() }),
    optional: z.string().email().optional(),
    defaulted: z.number().max(10).default(3),
    nullable: z.string().max(3).nullable(),
  };
  return Object.entries(schemas).map(([name, schema]) => ({
    name,
    schema: schema as unknown as FieldDef["schema"],
    filterable: true,
  }));
}

const documentFor = (z: typeof z4): unknown =>
  openApiFromSchema({ collections: [{ name: "things", fields: fields(z) }] } as unknown as DataDefinition);

describe("openApiFromSchema with Zod 3 and Zod 4", () => {
  it("lowers the same schema to the same document", () => {
    const four = documentFor(z4);
    expect(four).toEqual(documentFor(z3 as unknown as typeof z4));
    const text = JSON.stringify(four);
    for (const part of ['"format":"email"', '"exclusiveMinimum":0', '"minItems":1', '"enum":[1,2]', '"const":"x"']) {
      expect(text).toContain(part);
    }
  });

  it("lowers what only Zod 4 has", () => {
    const def = {
      collections: [
        {
          name: "things",
          fields: [
            { name: "mail", schema: z4.email() },
            { name: "either", schema: z4.literal(["a", "b"]) },
          ],
        },
      ],
    } as unknown as DataDefinition;
    const text = JSON.stringify(openApiFromSchema(def));
    expect(text).toContain('"format":"email"');
    expect(text).toContain('"enum":["a","b"]');
  });
});
