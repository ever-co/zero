/**
 * @ever-zero/proto-rest — REAL tests for `validateQuery`'s Standard-Schema issue-path normalization.
 *
 * A field's validator may report issues with a structured `path` (a mix of plain string segments and
 * `{ key }` wrapper objects, per the Standard-Schema spec). `validateQuery` lowers each issue into a
 * `ValidationIssue` and, when a path is present, prefixes it with the field name. These tests drive a
 * real field schema that REJECTS with such a path so the normalizer's object-segment / string-segment
 * arms and the path-present branch are exercised (validate.ts normalizeIssuePath + pushFieldIssues).
 */

import { describe, expect, it } from "vitest";
import type { StandardSchemaV1 } from "@ever-zero/core";
import { validateQuery } from "../src/validate.js";
import type { CollectionDef, FieldDef } from "../src/data-definition.js";

/** A field whose validator always rejects with the supplied Standard-Schema issues. */
function rejectingField(name: string, issues: readonly StandardSchemaV1.Issue[]): FieldDef {
  const schema = {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: () => ({ issues }),
    },
  } as unknown as StandardSchemaV1;
  return { name, schema, filterable: true };
}

/** A field whose validator always succeeds (echoes the value). */
function acceptingField(name: string): FieldDef {
  const schema = {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: (value: unknown) => ({ value }),
    },
  } as unknown as StandardSchemaV1;
  return { name, schema, filterable: true };
}

describe("validateQuery — issue path normalization", () => {
  it("prefixes the field name and unwraps both `{ key }` and plain-string path segments", async () => {
    const collection: CollectionDef = {
      name: "jobs",
      fields: [
        rejectingField("team", [
          // A mixed path: an object wrapper `{ key: "nested" }` AND a plain string segment "deep".
          { message: "must be a known team", path: [{ key: "nested" }, "deep"] },
        ]),
      ],
    };
    const result = await validateQuery(collection, { team: "unknown" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected rejection");
    expect(result.issues).toEqual([
      {
        field: "team",
        message: "must be a known team",
        code: "invalid_value",
        path: ["team", "nested", "deep"],
      },
    ]);
  });

  it("omits a path key when the issue carries no path (path-undefined arm)", async () => {
    const collection: CollectionDef = {
      name: "jobs",
      fields: [rejectingField("team", [{ message: "bad" }])],
    };
    const result = await validateQuery(collection, { team: "x" });
    if (result.ok) throw new Error("expected rejection");
    expect(result.issues).toEqual([
      { field: "team", message: "bad", code: "invalid_value" },
    ]);
  });

  it("accepts a conforming arg and returns the coerced value", async () => {
    const collection: CollectionDef = {
      name: "jobs",
      fields: [acceptingField("team")],
    };
    const result = await validateQuery(collection, { team: "robotics" });
    expect(result).toEqual({ ok: true, value: { team: "robotics" } });
  });
});
