/**
 * tool-input-schema.test.ts — REGRESSION for the live hosted-console crash
 * "TypeError: schema is not a function" (asSchema, prepareToolsAndToolChoice).
 *
 * AI SDK v7's `asSchema` (@ai-sdk/provider-utils) is:
 *   schema == null ? jsonSchema(…) : isSchema(schema) ? schema
 *     : "~standard" in schema ? (zod|standard) : schema()
 * — a value that is NOT null, NOT a wrapped AI-SDK Schema, and NOT a Standard Schema is CALLED as a
 * function. The console hands its gated tools a RAW json-schema object (`{}` / `{ type, properties }`),
 * which is none of those, so the first tool call threw "schema is not a function". `toToolInputSchema`
 * normalises such a value into a wrapped {@link jsonSchema} Schema so `asSchema` takes the `isSchema`
 * branch and returns it. Proper schemas (zod / already-wrapped / a thunk) pass straight through.
 */

import { describe, expect, it } from "vitest";
import { asSchema, jsonSchema } from "ai";
import { z } from "zod";

import { toToolInputSchema, buildToolSet } from "../src/tool-loop.js";
import type { AgentTool } from "../src/request.js";

const AI_SDK_SCHEMA_SYMBOL = Symbol.for("vercel.ai.schema");
const isWrappedSchema = (v: unknown): boolean =>
  typeof v === "object" && v !== null && (v as Record<PropertyKey, unknown>)[AI_SDK_SCHEMA_SYMBOL] === true;

describe("toToolInputSchema — normalises tool inputSchema for AI SDK v7 asSchema (crash regression)", () => {
  it("wraps a RAW json-schema object (the console's tool shape) so asSchema does NOT throw", () => {
    const raw = { type: "object", properties: { file: { type: "string" } }, additionalProperties: false };
    const normalised = toToolInputSchema(raw);
    expect(isWrappedSchema(normalised)).toBe(true);
    // The exact live failure: asSchema(rawObject) → "schema is not a function". Now it must not throw.
    expect(() => asSchema(normalised)).not.toThrow();
  });

  it("wraps an EMPTY object inputSchema (`{}` — the most common console tool) without throwing", () => {
    const normalised = toToolInputSchema({});
    expect(isWrappedSchema(normalised)).toBe(true);
    expect(() => asSchema(normalised)).not.toThrow();
  });

  it("turns null / undefined into a permissive object schema (a no-arg tool), never a crash", () => {
    for (const empty of [null, undefined]) {
      const normalised = toToolInputSchema(empty);
      expect(isWrappedSchema(normalised)).toBe(true);
      expect(() => asSchema(normalised)).not.toThrow();
    }
  });

  it("passes an already-wrapped AI-SDK Schema straight through (no double-wrap)", () => {
    const wrapped = jsonSchema<unknown>({ type: "object", properties: {} });
    expect(toToolInputSchema(wrapped)).toBe(wrapped);
  });

  it("passes a Zod (Standard) schema straight through — asSchema handles it via the zod branch", () => {
    const zodSchema = z.object({ file: z.string() });
    const normalised = toToolInputSchema(zodSchema);
    expect(normalised).toBe(zodSchema as unknown);
    expect(() => asSchema(normalised)).not.toThrow();
  });

  it("passes a thunk straight through (asSchema invokes it)", () => {
    const thunk = () => jsonSchema<unknown>({ type: "object" });
    expect(toToolInputSchema(thunk)).toBe(thunk as unknown);
  });
});

describe("buildToolSet — the console path: a raw-object tool no longer crashes asSchema end-to-end", () => {
  it("the projected tool's inputSchema is a wrapped Schema that asSchema accepts", () => {
    // EXACTLY the shape apps/cli console-surface.ts hands the loop (raw json-schema object).
    const tools: ReadonlyArray<AgentTool> = [
      {
        name: "read_content",
        description: "read a content file",
        input: { type: "object", properties: { file: { type: "string" } }, additionalProperties: false },
        invoke: async () => ({ ok: true }),
      },
    ];
    const set = buildToolSet(tools, () => {});
    const tool = set["read_content"]!;
    // prepareToolsAndToolChoice → asSchema(tool.inputSchema): must resolve, never "schema is not a function".
    expect(() => asSchema((tool as { inputSchema: unknown }).inputSchema)).not.toThrow();
  });
});
